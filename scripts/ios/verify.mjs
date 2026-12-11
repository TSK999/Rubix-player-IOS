import assert from 'node:assert/strict';
import { readFile, readdir, access } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
process.chdir(fileURLToPath(new URL('../../', import.meta.url)));
const read = (path) => readFile(path, 'utf8'),
  json = async (path) => JSON.parse(await read(path));
const hash = async (path) =>
  createHash('sha256')
    .update(await readFile(path))
    .digest('hex');
const config = await json('ios/build-config.json'),
  pkg = await json('package.json');
for (const name of ['core', 'ios', 'cli']) {
  const key = '@capacitor/' + name;
  assert.equal(pkg.dependencies?.[key] ?? pkg.devDependencies?.[key], config.capacitor);
  assert.equal(
    (await json('package-lock.json')).packages[`node_modules/${key}`].version,
    config.capacitor,
  );
}
const pin = (
  await json(config.project + '/project.xcworkspace/xcshareddata/swiftpm/Package.resolved')
).pins.find((p) => p.identity === 'capacitor-swift-pm');
assert.equal(pin.state.revision, config.capacitorRevision);
assert.equal(pin.state.version, config.capacitor);
assert.ok(
  (await read('ios/App/CapApp-SPM/Package.swift')).includes(`exact: "${config.capacitor}"`),
);
const nativeConfig = await json('ios/App/App/capacitor.config.json');
assert.ok(!nativeConfig.server?.url, 'Hosted websites cannot replace the bundled interface.');
assert.equal(nativeConfig.webDir, 'dist-ios');
assert.equal(nativeConfig.server.hostname, 'rubix.local');
const project = await read(config.project + '/project.pbxproj');
for (const file of ['RubixViewController.swift', 'RubixShellPlugin.swift'])
  assert.ok(project.includes(`${file} in Sources`), `${file} is not compiled`);
assert.ok(project.includes('relativePath = "../RubixShellCore"'));
assert.ok(project.includes(`MARKETING_VERSION = ${pkg.version};`));
assert.ok(
  (await read('ios/App/App/SceneDelegate.swift')).includes(
    'as? RubixViewController) ?? RubixViewController()',
  ),
);
assert.ok(
  (await read('ios/App/App/Base.lproj/Main.storyboard')).includes(
    'customClass="RubixViewController"',
  ),
);
assert.ok(!(await read('ios/App/App/Base.lproj/LaunchScreen.storyboard')).includes('imageView'));
assert.ok(
  !(await read('ios/App/App/Info.plist')).match(
    /NSAllowsArbitraryLoads|VPN|NSMicrophoneUsageDescription/,
  ),
);
assert.match(
  await read('ios/App/App/Info.plist'),
  /<key>UIBackgroundModes<\/key>\s*<array><string>audio<\/string><\/array>/,
);
const plugin = await read('ios/App/App/RubixShellPlugin.swift');
for (const method of [
  'restoreSession',
  'login',
  'logout',
  'metadata',
  'artwork',
  'playback',
  'playbackState',
])
  assert.ok(plugin.includes(`name: "${method}"`), `Missing native ${method} bridge`);
const driver = await read('ios/RubixShellCore/Sources/RubixShellCore/NativeAudioDriver.swift');
assert.equal((driver.match(/AVAudioPlayerNode\(\)/g) ?? []).length, 1);
assert.ok(driver.includes('AVAudioEngine()') && driver.includes('scheduleSegment'));
const icon = 'ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png';
assert.equal(await hash(icon), await hash('src-tauri/icons/ios/AppIcon-512@2x.png'));
const defaults = await json(
  'ios/RubixShellCore/Sources/RubixShellCore/Resources/launch-defaults.json',
);
assert.deepEqual(defaults.theme, (await json('src/services/theme/presets.json'))[0]);
const html = await read('dist-ios/index.html');
assert.ok(html.includes('data-platform="ios"') && html.includes('viewport-fit=cover'));
assert.ok(html.indexOf('/startup-theme.js') < html.indexOf('id="startup-screen"'));
assert.ok(html.includes('rubix player') && html.includes("media-src 'none'"));
const assets = await readdir('dist-ios/assets');
// IndexedDB is intentional for the new account-scoped non-secret listening outbox.
// Auth session persistence is exclusively provided by native AccountKeychain.
assert.ok((await read('src/services/rubix/storage.ts')).includes('RubixShell.accountStorage'));
assert.ok((await read('ios/App/App/RubixShellPlugin.swift')).includes('name: "accountStorage"'));
assert.ok(assets.some((name) => name.endsWith('.woff2')));
const logoHash = await hash('src-tauri/icons/app-icon.png');
assert.ok(
  (
    await Promise.all(
      assets
        .filter((name) => name.startsWith('app-icon-') && name.endsWith('.png'))
        .map((name) => hash('dist-ios/assets/' + name)),
    )
  ).includes(logoHash),
  'Exact animated application branding is missing',
);
for (const file of assets.filter((name) => name.endsWith('.js'))) {
  const code = await read('dist-ios/assets/' + file);
  assert.ok(
    !/createMediaElementSource|AudioContext|new Audio\(|serviceWorker|__TAURI_INTERNALS__|\/api\/auth\//.test(
      code,
    ),
    `Browser/Tauri services leaked into ${file}`,
  );
}
for (const name of ['sw.js', 'offline-range.js', 'manifest.webmanifest']) {
  let exists = true;
  try {
    await access('dist-ios/' + name);
  } catch {
    exists = false;
  }
  assert.equal(exists, false, `${name} must stay web-only`);
}
console.log(
  'iOS bundled assets, platform isolation, branding, theme fallback and native project checks passed. This does not compile Swift or produce an IPA.',
);
