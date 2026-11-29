import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const scratch = await mkdtemp(join(tmpdir(), 'dsh-verify-pack-'));
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

// Node >= 20.12 refuses to spawn .cmd/.bat on Windows without a shell (EINVAL).
const isCmd = (command) => process.platform === 'win32' && /\.(cmd|bat)$/i.test(command);
const q = (s) => (/[\s&|<>^"]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
function spawnCompat(command, args, options) {
  // `npm publish --dry-run` exports npm_config_dry_run to lifecycle scripts; strip it so the
  // inner `npm pack`/`npm install` really run and the smoke test works under a dry run too.
  const env = { ...process.env };
  delete env.npm_config_dry_run;
  delete env.NPM_CONFIG_DRY_RUN;
  options = { ...options, env };
  return isCmd(command)
    ? spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', [q(command), ...args.map(q)].join(' ')], { ...options, windowsVerbatimArguments: true })
    : spawnSync(command, args, options);
}

function run(command, args, opts = {}) {
  const result = spawnCompat(command, args, { cwd: opts.cwd || root, encoding: 'utf8', timeout: 180000 });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed (${result.status})\n${result.stdout}\n${result.stderr}`);
  return result.stdout;
}

try {
  const packageJson = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  const tarball = join(scratch, `${packageJson.name}-${packageJson.version}.tgz`);
  const packed = JSON.parse(run(npm, ['pack', '--ignore-scripts', '--pack-destination', scratch, '--json']));
  const required = [
    'bin/init.mjs',
    'scripts/check-buggy.mjs',
    'templates/starter/site/index.html',
    'templates/starter/dsh-verify.spec.json',
    'templates/starter/dsh-verify.fail.json',
  ];
  const packedFiles = new Set(packed[0].files.map(file => file.path));
  for (const file of required) {
    if (!packedFiles.has(file)) throw new Error(`packed tarball is missing ${file}`);
  }

  const install = join(scratch, 'install');
  await mkdir(install);
  // Pin npm's project root here; otherwise npm walks up to an ancestor package.json (e.g. in $HOME) and installs/audits there.
  await writeFile(join(install, 'package.json'), JSON.stringify({ name: 'dsh-verify-smoke-consumer', private: true }));
  run(npm, ['install', '--ignore-scripts', '--no-fund', tarball], { cwd: install });
  const audit = JSON.parse(run(npm, ['audit', '--json'], { cwd: install }));
  if (audit.metadata?.vulnerabilities?.total !== 0) throw new Error('packed consumer dependency audit is not clean');
  // Consumers resolve their own supported Playwright version. Download that
  // version's browser, not the source lockfile's potentially older revision.
  run(process.execPath, [join(install, 'node_modules/playwright/cli.js'), 'install', 'chromium'], { cwd: install });
  const installedBin = join(install, 'node_modules', '.bin', process.platform === 'win32' ? 'dsh-verify.cmd' : 'dsh-verify');
  const starter = join(install, 'dsh-verify-starter');
  run(installedBin, ['init'], { cwd: install });
  for (const [spec, expectedCode, expectedVerdict] of [
    ['dsh-verify.spec.json', 0, 'PASS'],
    ['dsh-verify.fail.json', 1, 'FAIL'],
  ]) {
    const result = spawnCompat(installedBin, ['--spec', spec, '--out', `out-${expectedVerdict.toLowerCase()}`, '--json'], {
      cwd: starter,
      encoding: 'utf8',
      timeout: 120000,
    });
    if (result.error) throw result.error;
    if (result.status !== expectedCode) throw new Error(`${spec}: expected exit ${expectedCode}, got ${result.status}\n${result.stdout}\n${result.stderr}`);
    const report = JSON.parse(result.stdout.trim().split('\n').at(-1));
    if (report.verdict !== expectedVerdict) throw new Error(`${spec}: expected ${expectedVerdict}, got ${report.verdict}`);
  }
  console.log('packed CLI smoke passed: init, real-browser PASS fixture, and intentional FAIL fixture');
} finally {
  await rm(scratch, { recursive: true, force: true });
}
