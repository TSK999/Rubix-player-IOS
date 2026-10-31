// Windows/Linux/macOS preparation; compilation itself belongs on macOS.
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
process.chdir(fileURLToPath(new URL('../../', import.meta.url)));
const readJSON = async (path) => JSON.parse(await readFile(path, 'utf8'));
const config = await readJSON('ios/build-config.json'),
  pkg = await readJSON('package.json');
for (const name of ['core', 'ios', 'cli']) {
  const key = '@capacitor/' + name;
  if (
    (pkg.dependencies?.[key] ?? pkg.devDependencies?.[key]) !== config.capacitor ||
    (await readJSON(`node_modules/${key}/package.json`)).version !== config.capacitor
  )
    throw Error(`Install locked Capacitor ${config.capacitor}: npm ci`);
}
const bundleID = process.env.RUBIX_IOS_APP_ID || config.bundleIdentifier;
const build = process.env.RUBIX_IOS_BUILD_NUMBER || '1';
if (!/^[a-zA-Z][a-zA-Z0-9]*(\.[a-zA-Z][a-zA-Z0-9-]*){2,}$/.test(bundleID))
  throw Error('Invalid iOS bundle identifier.');
if (!/^[1-9][0-9]{0,8}$/.test(build))
  throw Error('iOS build number must be an independent positive integer (up to 9 digits).');
let project = await readFile(config.project + '/project.pbxproj', 'utf8');
project = project
  .replace(/MARKETING_VERSION = [^;]+;/g, `MARKETING_VERSION = ${pkg.version};`)
  .replace(/CURRENT_PROJECT_VERSION = [^;]+;/g, `CURRENT_PROJECT_VERSION = ${build};`)
  .replace(/PRODUCT_BUNDLE_IDENTIFIER = [^;]+;/g, `PRODUCT_BUNDLE_IDENTIFIER = ${bundleID};`);
await writeFile(config.project + '/project.pbxproj', project);
// Derive native fallback from the same bundled preset data used by React.
const theme = (await readJSON('src/services/theme/presets.json'))[0];
const appearance = {
  theme,
  background: theme.colors.background,
  text: theme.colors.text,
  textMuted: theme.colors.textMuted,
};
const resource = 'ios/RubixShellCore/Sources/RubixShellCore/Resources/launch-defaults.json';
await mkdir(dirname(resource), { recursive: true });
await writeFile(resource, JSON.stringify(appearance, null, 2) + '\n');
// Exact existing application icon: never replace it with Capacitor's template art.
const icon = 'ios/App/App/Assets.xcassets/AppIcon.appiconset';
await copyFile('src-tauri/icons/ios/AppIcon-512@2x.png', icon + '/AppIcon-512@2x.png');
await writeFile(
  icon + '/Contents.json',
  JSON.stringify(
    {
      images: [
        { filename: 'AppIcon-512@2x.png', idiom: 'universal', platform: 'ios', size: '1024x1024' },
      ],
      info: { author: 'xcode', version: 1 },
    },
    null,
    2,
  ) + '\n',
);
console.log(
  `Prepared Rubix Player ${pkg.version}, iOS build ${build}, ${bundleID}. No device binary was built.`,
);
