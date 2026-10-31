import { readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
const folder = 'ios-build/reports/';
const frontend = JSON.parse(await readFile(folder + 'frontend.json', 'utf8'));
const e2e = JSON.parse(await readFile(folder + 'playwright.json', 'utf8'));
const rust = await readFile(folder + 'rust.log', 'utf8');
const web = await readFile(folder + 'web.log', 'utf8');
const rustCount = /test result: ok\. (\d+) passed; 0 failed; 0 ignored/.exec(rust);
const webCount = /# pass (\d+)/.exec(web);
if (
  !frontend.success ||
  frontend.numFailedTests ||
  frontend.numPendingTests ||
  !e2e.stats.expected ||
  e2e.stats.unexpected ||
  e2e.stats.flaky ||
  e2e.stats.skipped ||
  !rustCount ||
  !webCount ||
  !/# fail 0/.test(web)
)
  throw Error('Incomplete or failed regression reports.');
const report = {
  status: 'passed',
  sourceCommit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  frontend: { passed: frontend.numPassedTests, failed: frontend.numFailedTests },
  desktopBrowser: { passed: e2e.stats.expected, failed: e2e.stats.unexpected },
  rustCore: { passed: Number(rustCount[1]) },
  webServer: { passed: Number(webCount[1]) },
  checks: [
    'desktop frontend build',
    'test TypeScript check',
    'iOS frontend build and isolation checks',
    'web frontend build',
    'IPA validator unit tests',
  ],
  windowsPackaging: 'not run in this workflow',
  nativePlayback: 'native background playback, EQ and speed; Apple tests run in device job',
};
await writeFile(folder + 'shared-checks.json', JSON.stringify(report, null, 2) + '\n');
console.log(report);
