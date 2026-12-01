// dsh-verify record <url>: open Playwright codegen, then convert what was clicked into a spec.
// Unsupported statements are listed on stderr, never silently rewritten.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { toSpec } from '../scripts/codegen-to-spec.mjs';

const HELP = `usage: dsh-verify record <url> [--out <spec.json>] [--browser chromium|firefox|webkit]

Opens a Playwright codegen window. Click through your app, then close the window.
The recording is converted into a dsh-verify spec (default: dsh-verify.recorded.json).
An existing output file is never overwritten. Statements that cannot be converted are listed.
Add expect_* assertions by hand: a recording has no checks, and a spec with none FAILS.
`;

function parse(args) {
  const o = { url: null, out: 'dsh-verify.recorded.json', browser: 'chromium', help: false };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--help') o.help = true;
    else if (a === '--out' || a === '--browser') { if (!args[i + 1]) return null; o[a.slice(2)] = args[++i]; }
    else if (a.startsWith('-') || o.url) return null;
    else o.url = a;
  }
  return o;
}

export async function main(args) {
  const o = parse(args);
  if (!o || (!o.help && !o.url) || !['chromium', 'firefox', 'webkit'].includes(o.browser)) {
    process.stderr.write(HELP);
    process.exitCode = 2;
    return;
  }
  if (o.help) { process.stdout.write(HELP); return; }
  const out = resolve(o.out);
  const cli = join(dirname(createRequire(import.meta.url).resolve('playwright/package.json')), 'cli.js');
  const dir = await mkdtemp(join(tmpdir(), 'dshv-record-'));
  const gen = join(dir, 'codegen.js');
  try {
    const code = await new Promise((res, rej) => {
      const p = spawn(process.execPath, [cli, 'codegen', '--target', 'javascript', '-b', o.browser, '-o', gen, o.url], { stdio: 'inherit' });
      p.on('error', rej);
      p.on('close', res);
    });
    if (code !== 0) { console.error(`record: codegen exited with code ${code}`); process.exitCode = 2; return; }
    const source = await readFile(gen, 'utf8').catch(() => '');
    const { spec, skipped } = toSpec(source, { title: `recorded from ${o.url}` });
    for (const s of skipped) console.error(`record: skipped (${s.reason}): ${s.line}`);
    if (!spec.steps.length) { console.error('record: nothing convertible was recorded; no file written'); process.exitCode = 1; return; }
    try {
      await writeFile(out, JSON.stringify(spec, null, 2) + '\n', { flag: 'wx' });
    } catch (e) {
      if (e.code === 'EEXIST') { console.error(`record: refusing to overwrite existing file: ${out}`); process.exitCode = 1; return; }
      throw e;
    }
    console.log(`Wrote ${spec.steps.length} steps to ${out}` + (skipped.length ? ` (${skipped.length} skipped)` : ''));
    console.log('Add expect_* steps, then run: npx dsh-verify --spec ' + o.out);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
