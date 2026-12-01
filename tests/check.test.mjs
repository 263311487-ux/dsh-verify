import { test } from 'node:test';
import assert from 'node:assert';
import { createServer } from 'node:http';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main as check } from '../bin/check.mjs';

function serve(handler) {
  return new Promise((res) => {
    const s = createServer(handler).listen(0, '127.0.0.1', () => res({ s, url: `http://127.0.0.1:${s.address().port}/` }));
  });
}

async function run(args) {
  const prev = process.exitCode;
  process.exitCode = undefined;
  const log = console.log;
  console.log = () => {};
  try { await check(args); return process.exitCode ?? 0; } finally { console.log = log; process.exitCode = prev; }
}

test('check passes on a clean page', async () => {
  const { s, url } = await serve((q, r) => r.end('<h1>ok</h1>'));
  try {
    const out = await mkdtemp(join(tmpdir(), 'dshv-chk-'));
    assert.equal(await run([url, '--out', out]), 0);
  } finally { s.close(); }
});

test('check fails on a console error and a 404', async () => {
  const { s, url } = await serve((q, r) => {
    if (q.url === '/') return r.end('<h1>bad</h1><script>console.error("boom");fetch("/missing.json")</script>');
    r.statusCode = 404; r.end('nf');
  });
  try {
    const out = await mkdtemp(join(tmpdir(), 'dshv-chk-'));
    assert.equal(await run([url, '--out', out]), 1);
  } finally { s.close(); }
});

test('check rejects a missing url and non-http schemes with exit 2', async () => {
  const err = process.stderr.write;
  process.stderr.write = () => true;
  try {
    assert.equal(await run([]), 2);
    assert.equal(await run(['file:///x']), 2);
  } finally { process.stderr.write = err; }
});

test('check fails on an empty page', async () => {
  const { s, url } = await serve((q, r) => r.end('<html><body></body></html>'));
  try {
    const out = await mkdtemp(join(tmpdir(), 'dshv-chk-'));
    assert.equal(await run([url, '--out', out]), 1);
  } finally { s.close(); }
});

test('check passes on a page whose content renders late', async () => {
  const { s, url } = await serve((q, r) => r.end('<body><script>setTimeout(() => { document.body.textContent = "late"; }, 1500)</script></body>'));
  try {
    const out = await mkdtemp(join(tmpdir(), 'dshv-chk-'));
    assert.equal(await run([url, '--out', out]), 0);
  } finally { s.close(); }
});

test('check exits 2 when the server is not reachable', async () => {
  const { s, url } = await serve((q, r) => r.end('x'));
  await new Promise((res) => s.close(res));
  const err = process.stderr.write;
  process.stderr.write = () => true;
  try {
    const out = await mkdtemp(join(tmpdir(), 'dshv-chk-'));
    assert.equal(await run([url, '--out', out]), 2);
  } finally { process.stderr.write = err; }
});

test('--version and -v print the package version', async () => {
  const { execFileSync } = await import('node:child_process');
  const { readFileSync } = await import('node:fs');
  const want = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
  const bin = new URL('../bin/verify.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
  for (const flag of ['--version', '-v']) {
    assert.equal(execFileSync(process.execPath, [bin, flag], { encoding: 'utf8' }).trim(), want);
  }
});

test('--wait widens the settle window; invalid values exit 2', async () => {
  const { s, url } = await serve((q, r) => r.end('<body>hi<script>setTimeout(() => { throw new Error("late"); }, 3000)</script></body>'));
  try {
    const out = await mkdtemp(join(tmpdir(), 'dshv-chk-'));
    assert.equal(await run([url, '--wait', '4500', '--out', out]), 1);
    const err = process.stderr.write;
    process.stderr.write = () => true;
    try {
      for (const w of ['0', 'abc', '70000']) assert.equal(await run([url, '--wait', w]), 2);
    } finally { process.stderr.write = err; }
  } finally { s.close(); }
});
