import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
process.chdir(fileURLToPath(new URL('../../', import.meta.url)));
const config = JSON.parse(await readFile('ios/build-config.json', 'utf8'));
const manifest = await readFile('ios/App/CapApp-SPM/Package.swift', 'utf8');
if (!manifest.includes(`exact: "${config.capacitor}"`))
  throw Error('Capacitor generated an unexpected Swift package constraint.');
const lock = {
  pins: [
    {
      identity: 'capacitor-swift-pm',
      kind: 'remoteSourceControl',
      location: 'https://github.com/ionic-team/capacitor-swift-pm.git',
      state: { revision: config.capacitorRevision, version: config.capacitor },
    },
  ],
  version: 2,
};
const path = config.project + '/project.xcworkspace/xcshareddata/swiftpm/Package.resolved';
await mkdir(dirname(path), { recursive: true });
await writeFile(path, JSON.stringify(lock, null, 2) + '\n');
console.log(`Pinned native Capacitor ${config.capacitor} (${config.capacitorRevision}).`);
