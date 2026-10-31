"""Validate a complete physical-device bundle, including Mach-O platform commands.

This is also importable by the packager and unit tests. arm64 alone is insufficient:
the simulator uses that CPU architecture too. No claim of signing/installability.
"""
import argparse
import hashlib
import json
import plistlib
import stat
import struct
import zipfile
from pathlib import Path, PurePosixPath


def require(condition, message):
    if not condition:
        raise ValueError(message)


def device_macho(data):
    require(len(data) >= 32, "Truncated Mach-O")
    magic = data[:4]
    if magic in (b"\xca\xfe\xba\xbe", b"\xca\xfe\xba\xbf"):
        wide = magic[-1] == 0xBF
        count = struct.unpack_from(">I", data, 4)[0]
        require(0 < count <= 8, "Invalid universal binary")
        for i in range(count):
            offset = 8 + i * (32 if wide else 20)
            cpu = struct.unpack_from(">I", data, offset)[0]
            start, size = struct.unpack_from(">QQ" if wide else ">II", data, offset + 8)
            require(cpu == 0x0100000C and start + size <= len(data), "Expected arm64 device slices")
            device_macho(data[start:start + size])
        return
    require(magic == b"\xcf\xfa\xed\xfe", "Expected a 64-bit little-endian Mach-O")
    cpu, _, _, count, size = struct.unpack_from("<IIIII", data, 4)
    require(cpu == 0x0100000C, "Expected arm64")
    require(count < 10000 and 32 + size <= len(data), "Invalid Mach-O load commands")
    offset, platform = 32, None
    for _ in range(count):
        command, length = struct.unpack_from("<II", data, offset)
        require(length >= 8 and offset + length <= 32 + size, "Invalid Mach-O load command length")
        if command == 0x32:  # LC_BUILD_VERSION: PLATFORM_IOS=2; IOSSIMULATOR=7.
            require(length >= 24, "Invalid LC_BUILD_VERSION")
            platform = struct.unpack_from("<I", data, offset + 8)[0]
        offset += length
    require(platform == 2, f"Expected physical iOS platform 2; received {platform}")


def validate_ipa(path, bundle_id, version, build, deployment_target):
    path = Path(path)
    with zipfile.ZipFile(path) as archive:
        entries = archive.infolist()
        names = {entry.filename for entry in entries}
        require(len(names) == len(entries), "Duplicate ZIP entries")
        for name in names:
            require(not name.startswith("/") and ".." not in PurePosixPath(name).parts, "Unsafe ZIP path")
        roots = {"/".join(name.split("/")[:2]) for name in names if name.startswith("Payload/") and len(name.split("/")) >= 3}
        require(len(roots) == 1, "IPA must have exactly one Payload/*.app")
        root = roots.pop()
        require(root.endswith(".app"), "Payload does not contain an application")
        info = plistlib.loads(archive.read(root + "/Info.plist"))
        require(info.get("CFBundleIdentifier") == bundle_id, "Wrong bundle identifier")
        require(info.get("CFBundleShortVersionString") == version, "Wrong marketing version")
        require(info.get("CFBundleVersion") == str(build), "Wrong independent iOS build number")
        require(info.get("MinimumOSVersion") == deployment_target, "Wrong deployment target")
        require(info.get("CFBundleDisplayName") == "Rubix Player", "Wrong display name")
        require(1 in info.get("UIDeviceFamily", []), "iPhone support missing")
        require(info.get("CFBundleSupportedPlatforms") == ["iPhoneOS"], "Simulator product")
        require(info.get("UIBackgroundModes") == ["audio"], "Native audio background mode missing or unexpected modes added")
        executable = info.get("CFBundleExecutable", "")
        require(executable and "/" not in executable, "Invalid executable name")
        binary = root + "/" + executable
        require(archive.getinfo(binary).external_attr >> 16 & stat.S_IXUSR, "Executable permissions were lost")
        device_macho(archive.read(binary))
        binaries = [binary]
        for name in sorted(names):
            require(not name.endswith("embedded.mobileprovision"), "Unsigned artifact contains a provisioning profile")
            if name.endswith(".framework/Info.plist"):
                framework = plistlib.loads(archive.read(name))
                native = str(PurePosixPath(name).parent / framework["CFBundleExecutable"])
                device_macho(archive.read(native))
                require(archive.getinfo(native).external_attr >> 16 & stat.S_IXUSR, "Framework executable permissions were lost")
                binaries.append(native)
            elif name.endswith(".dylib"):
                device_macho(archive.read(name))
                binaries.append(name)
        config = json.loads(archive.read(root + "/capacitor.config.json"))
        require(not config.get("server", {}).get("url"), "Hosted server.url is prohibited")
        require(config.get("appId") == bundle_id, "Capacitor/native bundle identity mismatch")
        require(config.get("server", {}).get("hostname") == "rubix.local", "Unexpected bundled origin")
        html = archive.read(root + "/public/index.html").decode("utf8")
        require('data-platform="ios"' in html and 'rubix player' in html, "Bundled iOS interface missing")
        require(root + "/public/startup-theme.js" in names, "Early theme script missing")
        require(any(name.endswith(".woff2") for name in names), "Bundled fonts missing")
        require(not any(name.endswith("/sw.js") or name.endswith("/manifest.webmanifest") for name in names), "Web service worker/PWA leaked into iOS")
        require(root + "/Assets.car" in names, "Compiled application branding missing")
    return {"status": "validated", "file": path.name, "bytes": path.stat().st_size,
            "sha256": hashlib.sha256(path.read_bytes()).hexdigest(), "bundleIdentifier": bundle_id,
            "version": version, "build": str(build), "deploymentTarget": deployment_target,
            "platform": "physical iOS (LC_BUILD_VERSION = 2)", "nativeBinaries": binaries,
            "signing": "Unsigned; signing and physical installation not verified"}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("ipa")
    parser.add_argument("--bundle-id", required=True)
    parser.add_argument("--version", required=True)
    parser.add_argument("--build", required=True)
    parser.add_argument("--deployment-target", default="15.0")
    args = parser.parse_args()
    print(json.dumps(validate_ipa(args.ipa, args.bundle_id, args.version, args.build, args.deployment_target), indent=2))
