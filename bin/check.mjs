// dsh-verify check <url>: zero-config smoke check, no spec needed.
// Builds a default spec in memory and runs it through the normal engine (runOne).
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { runOne } from './verify.mjs';

const HELP = `usage: dsh-verify check <url> [--out <dir>] [--browser chromium|firefox|webkit] [--wait <ms>]

Zero-config check of a running page, no spec file needed. Opens the URL in a real browser and fails on:
  uncaught page errors, console errors, failed or 4xx/5xx requests, or an empty page (no visible <body>).
A screenshot and report.html are saved to --out (default: dsh-verify-out).
--wait <ms>: settle time after network idle before judging the page (default 1000, 1-60000). Errors that appear later than this window are not seen.
exit codes: 0 passed | 1 check failed | 2 environment/usage error
A PASS covers only these generic checks; write a spec for app-specific behavior.
`;

function parse(args) {
  const o = { url: null, out: 'dsh-verify-out', browser: 'chromium', wait: 1000, help: false };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--help') o.help = true;
    else if (a === '--out' || a === '--browser') { if (!args[i + 1]) return null; o[a.slice(2)] = args[++i]; }
    else if (a === '--wait') {
      const v = args[++i];
      if (!/^[1-9]\d{0,4}$/.test(v || '') || Number(v) > 60000) return null;
      o.wait = Number(v);
    }
    else if (a.startsWith('-') || o.url) return null;
    else o.url = a;
  }
  return o;
}

export async function main(args) {
  const o = parse(args);
  if (o && o.help) { process.stdout.write(HELP); return; }
  let okUrl = false;
  try { okUrl = !!o && !!o.url && /^https?:$/.test(new URL(o.url).protocol); } catch {}
  if (!o || !okUrl || !['chromium', 'firefox', 'webkit'].includes(o.browser)) {
    process.stderr.write(HELP);
    process.exitCode = 2;
    return;
  }
  const dir = await mkdtemp(join(tmpdir(), 'dshv-check-'));
  try {
    const spec = {
      title: `check ${o.url}`,
      steps: [
        { action: 'goto', url: o.url },
        { action: 'wait', ms: o.wait, idle: true },
        { action: 'expect_not_empty' },
        { action: 'expect_console_errors', present: false },
        { action: 'expect_network_errors', present: false },
        { action: 'screenshot', name: 'page' },
      ],
    };
    const specPath = join(dir, 'check.spec.json');
    await writeFile(specPath, JSON.stringify(spec));
    const r = await runOne(specPath, resolve(o.out), { browser: o.browser });
    console.log(`\ndsh-verify check: ${r.ok ? 'PASS' : 'FAIL'} (${r.passed}/${r.total}) ${o.url}`);
    for (const f of r.failed) console.log(`  x ${f.action}${f.selector ? ' ' + f.selector : ''}: ${f.detail}`);
    if (r.report) console.log(`report: ${r.report}`);
    process.exitCode = r.failed.some((f) => f.action === 'goto') ? 2 : (r.ok ? 0 : 1);
  } catch (e) {
    console.error(`check: ${String((e && e.message) || e).split('\n')[0]}`);
    process.exitCode = 2;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
