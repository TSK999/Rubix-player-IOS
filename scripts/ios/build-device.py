"""macOS-only, unsigned physical-device build. Never runs a signing export."""
import json
import os
import platform
import re
import shutil
import subprocess
import sys
from pathlib import Path
from validate_ipa import require, validate_ipa

root = Path(__file__).resolve().parents[2]
os.chdir(root)
config = json.loads(Path("ios/build-config.json").read_text())
package = json.loads(Path("package.json").read_text())
require(platform.system() == "Darwin", "Xcode compilation requires the macOS workflow; no IPA was built.")
output = root / "ios-build"
reports = output / "reports"
reports.mkdir(parents=True, exist_ok=True)
os.environ["DEVELOPER_DIR"] = config["developerDir"]
require(Path(config["developerDir"]).is_dir(), f"Selected Xcode is unavailable: {config['developerDir']}. Update the explicit toolchain; do not silently use another Xcode.")


def run(args, log=None):
    result = subprocess.run(args, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if log:
        (reports / log).write_text(result.stdout + result.stderr)
    if result.returncode:
        print(result.stdout, result.stderr, file=sys.stderr)
        raise RuntimeError(f"{args[0]} failed ({result.returncode}); no validated IPA is available.")
    return result.stdout.strip()


tools = {"xcode": run(["xcodebuild", "-version"]), "swift": run(["swift", "--version"]),
         "sdk": run(["xcrun", "--sdk", "iphoneos", "--show-sdk-version"]),
         "node": run(["node", "--version"]), "npm": run(["npm", "--version"]),
         "macOS": run(["sw_vers"]), "runner": os.environ.get("RUNNER_OS", "local macOS"),
         "imageVersion": os.environ.get("ImageVersion", "not provided")}
require(tools["xcode"].splitlines()[0] == "Xcode " + config["xcode"], "Unexpected Xcode version")
revision = run(["git", "rev-parse", "HEAD"])
checks = json.loads((reports / "shared-checks.json").read_text())
require(checks["sourceCommit"] == revision and checks["status"] == "passed", "Shared checks must pass on this exact revision first")
run(["swift", "test", "--package-path", "ios/RubixShellCore"], "swift-tests.log")
native_log = (reports / "swift-tests.log").read_text()
native_counts = [int(count) for count in re.findall(r"Executed (\d+) tests?, with 0 failures", native_log)]
require(native_counts and max(native_counts) >= 25, "Expected all native preferences, transport, decoder and queue tests to execute")
native_tests = {"passed": max(native_counts), "failed": 0, "evidence": "reports/swift-tests.log"}
print(f"Native tests passed: {native_tests['passed']}.", flush=True)
project = str(root / config["project"])
base = ["xcodebuild", "-project", project, "-scheme", config["scheme"], "-configuration", "Release",
        "-sdk", "iphoneos", "-destination", "generic/platform=iOS",
        "-derivedDataPath", str(output / "DerivedData"),
        "-clonedSourcePackagesDirPath", str(output / "SourcePackages"),
        "-onlyUsePackageVersionsFromResolvedFile"]
listing = json.loads(run(["xcodebuild", "-list", "-json", "-project", project], "project-list.json"))
require(config["scheme"] in listing["project"]["schemes"] and config["target"] in listing["project"]["targets"], "Configured target/scheme is absent")
run(base + ["-resolvePackageDependencies"], "resolve-packages.log")
lock = json.loads(Path(config["project"], "project.xcworkspace/xcshareddata/swiftpm/Package.resolved").read_text())
pin = next(item for item in lock["pins"] if item["identity"] == "capacitor-swift-pm")
require(pin["state"]["revision"] == config["capacitorRevision"] and pin["state"]["version"] == config["capacitor"], "Native dependency pin changed")
unsigned = ["CODE_SIGNING_ALLOWED=NO", "CODE_SIGNING_REQUIRED=NO", "CODE_SIGN_IDENTITY=", "DEVELOPMENT_TEAM=", "ONLY_ACTIVE_ARCH=NO", "ARCHS=arm64"]
settings = json.loads(run(base + ["-disableAutomaticPackageResolution", "-showBuildSettings", "-json"] + unsigned, "build-settings.json"))
values = next(item["buildSettings"] for item in settings if item["target"] == config["target"])
require(values["PLATFORM_NAME"] == "iphoneos" and values["IPHONEOS_DEPLOYMENT_TARGET"] == config["deploymentTarget"], "Expected physical device settings")
require(re.fullmatch(r"[1-9][0-9]{0,8}", values["CURRENT_PROJECT_VERSION"]), "Invalid iOS build number")
require(values["MARKETING_VERSION"] == package["version"], "Unexpected application version")
run(base + ["-disableAutomaticPackageResolution", "build"] + unsigned, "xcode-build.log")
app = Path(values["TARGET_BUILD_DIR"]) / values["FULL_PRODUCT_NAME"]
require(app.is_dir() and app.suffix == ".app", "Xcode product is missing")
# Detect accidental Apple signing, including embedded frameworks. No credentials
# or provisioning are requested. A toolchain's ad-hoc hash is not Apple signing.
for candidate in [app] + list(app.rglob("*.framework")):
    signature = subprocess.run(["codesign", "-dvv", str(candidate)], capture_output=True, text=True)
    details = signature.stdout + signature.stderr
    require("Authority=" not in details and re.search(r"TeamIdentifier=(?!not set)[^\n]+", details) is None, "Unexpected Apple-signed content")
payload = output / "package" / "Payload"
if payload.parent.exists():
    shutil.rmtree(payload.parent)
payload.mkdir(parents=True)
run(["ditto", str(app), str(payload / app.name)])
name = f"RubixPlayer-{package['version']}-{values['CURRENT_PROJECT_VERSION']}-unsigned.ipa"
ipa = output / name
ipa.unlink(missing_ok=True)
run(["ditto", "-c", "-k", "--keepParent", "--norsrc", str(payload), str(ipa)])
validation = validate_ipa(ipa, values["PRODUCT_BUNDLE_IDENTIFIER"], package["version"], values["CURRENT_PROJECT_VERSION"], config["deploymentTarget"])
report = {"milestone": 3, "sourceCommit": revision, "tools": tools, "project": config["project"], "scheme": config["scheme"],
          "target": config["target"], "productName": values["FULL_PRODUCT_NAME"], "artifact": validation,
          "sharedTests": checks, "nativeTests": native_tests,
          "signing": "not performed", "installation": "not tested", "physicalDeviceTests": "not tested",
          "nativePlayback": "native AVAudioEngine with EQ, varispeed/time-pitch and native queue",
          "privateServerConnection": "not tested in CI", "backgroundPlayback": "implemented; iPhone lock/route/network testing still required", "nativeEffects": "EQ/preamp and speed/pitch implemented; reverb/visualization not included"}
(output / "build-report.json").write_text(json.dumps(report, indent=2) + "\n")
(output / (name + ".sha256")).write_text(validation["sha256"] + "  " + name + "\n")
print(json.dumps(report, indent=2))
