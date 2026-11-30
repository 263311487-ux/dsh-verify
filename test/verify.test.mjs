import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function run(args) {
  return spawnSync(process.execPath, [join(ROOT, 'bin/verify.mjs'), ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 120000,
    env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: undefined },
  });
}

test('fixed build passes end-to-end', () => {
  const r = run(['--spec', 'demo/fixed.json', '--out', mkdtempSync(join(tmpdir(), 'dshv-t-' ))]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /PASS \(11\/11\)/);
});

test('buggy build fails on the missing .dark style', () => {
  const r = run(['--spec', 'demo/buggy.json', '--out', mkdtempSync(join(tmpdir(), 'dshv-t-'))]);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /FAIL \(10\/11\)/);
  assert.match(r.stdout, /expect_style_changed/);
});

test('--json emits a machine-readable verdict', () => {
  const r = run(['--spec', 'demo/fixed.json', '--out', mkdtempSync(join(tmpdir(), 'dshv-t-')), '--json']);
  assert.equal(r.status, 0);
  const out = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.equal(out.verdict, 'PASS');
  assert.equal(out.passed, out.total);
  assert.equal(out.specs.length, 1);
  assert.equal(out.specs[0].failed.length, 0);
  assert.match(out.specs[0].report, /report\.html$/);
});

test('no args prints help and exits 2', () => {
  const r = run([]);
  assert.equal(r.status, 2);
  assert.match(r.stdout, /usage: dsh-verify/);
});

test('--help exits 0', () => {
  const r = run(['--help']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /actions:/);
});

test('expect_navigation follows a link to a second page', () => {
  const r = run(['--spec', 'test/fixtures/nav/nav-spec.json', '--out', mkdtempSync(join(tmpdir(), 'dshv-t-'))]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /PASS \(4\/4\)/);
});

test('glob runs many specs and aggregates a FAIL when any fails', () => {
  const r = run(['--spec', 'demo/*.json', '--out', mkdtempSync(join(tmpdir(), 'dshv-t-')), '--json']);
  assert.equal(r.status, 1);
  const out = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.equal(out.verdict, 'FAIL');
  assert.equal(out.total, 2);
  assert.equal(out.passed, 1);
  const names = out.specs.map((s) => s.name);
  assert.ok(names.includes('buggy.json'));
  assert.ok(names.includes('fixed.json'));
});

import { writeFileSync, existsSync, readFileSync } from 'node:fs';

function smokeSpec(extra) {
  const dir = mkdtempSync(join(tmpdir(), 'dshv-noassert-'));
  const file = join(dir, 'spec.json');
  writeFileSync(file, JSON.stringify({
    ...extra,
    steps: [{ action: 'goto', url: 'data:text/html,<h1>hi</h1>' }, { action: 'wait', ms: 10 }],
  }));
  return { file, dir };
}

test('a spec with no expect_* step fails instead of passing', () => {
  const { file, dir } = smokeSpec({});
  const r = run(['--spec', file, '--out', dir, '--json']);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  const out = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.equal(out.verdict, 'FAIL');
  assert.ok(out.specs[0].failed.some((f) => f.action === 'no_assertions'));
});

test('allowNoAssertions: true lets a smoke-only spec pass', () => {
  const { file, dir } = smokeSpec({ allowNoAssertions: true });
  const r = run(['--spec', file, '--out', dir, '--json']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(JSON.parse(r.stdout.trim().split('\n').pop()).verdict, 'PASS');
});

function asyncSpec(steps) {
  const dir = mkdtempSync(join(tmpdir(), 'dshv-async-'));
  const html = '<h1 id="t">loading</h1><script>setTimeout(()=>{document.getElementById("t").textContent="ready"},300)</script>';
  const file = join(dir, 'spec.json');
  writeFileSync(file, JSON.stringify({ steps: [{ action: 'goto', url: 'data:text/html,' + encodeURIComponent(html) }, ...steps] }));
  return { file, dir };
}

test('expect_text retries until async content appears', () => {
  const { file, dir } = asyncSpec([{ action: 'expect_text', selector: '#t', text: 'ready', exact: true }]);
  const r = run(['--spec', file, '--out', dir, '--json']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('expect_text still fails after its timeout when content never appears', () => {
  const { file, dir } = asyncSpec([{ action: 'expect_text', selector: '#t', text: 'never', timeout: 600 }]);
  const r = run(['--spec', file, '--out', dir, '--json']);
  assert.equal(r.status, 1, r.stdout + r.stderr);
});

test('a failing run saves failure.png and references it in the report; a passing run does not', () => {
  const badOut = mkdtempSync(join(tmpdir(), 'dshv-t-'));
  const bad = run(['--spec', 'demo/buggy.json', '--out', badOut]);
  assert.equal(bad.status, 1, bad.stdout + bad.stderr);
  assert.ok(existsSync(join(badOut, 'failure.png')), 'failure.png must exist after a failed run');
  assert.match(readFileSync(join(badOut, 'report.html'), 'utf8'), /failure\.png/);

  const goodOut = mkdtempSync(join(tmpdir(), 'dshv-t-'));
  const good = run(['--spec', 'demo/fixed.json', '--out', goodOut]);
  assert.equal(good.status, 0, good.stdout + good.stderr);
  assert.equal(existsSync(join(goodOut, 'failure.png')), false);
});

test('new actions work, viewport is configurable, and ${ENV} secrets never reach the report', () => {
  const html = '<input id="u"><input id="cb" type="checkbox"><select id="s"><option value="a">A</option><option value="b">B</option></select>'
    + '<button id="h" onmouseover="this.dataset.hot=1">h</button><ul><li>1</li><li>2</li></ul><div id="w"></div>'
    + '<script>document.getElementById("w").textContent=innerWidth</script>';
  const dir = mkdtempSync(join(tmpdir(), 'dshv-act-'));
  const file = join(dir, 'spec.json');
  writeFileSync(file, JSON.stringify({
    viewport: { width: 500, height: 600 },
    steps: [
      { action: 'goto', url: 'data:text/html,' + encodeURIComponent(html) },
      { action: 'fill', selector: '#u', text: '${DSHV_TEST_SECRET}' },
      { action: 'expect_value', selector: '#u', value: '${DSHV_TEST_SECRET}' },
      { action: 'check', selector: '#cb' },
      { action: 'select', selector: '#s', value: 'b' },
      { action: 'expect_value', selector: '#s', value: 'b' },
      { action: 'hover', selector: '#h' },
      { action: 'expect_attribute', selector: '#h', name: 'data-hot', value: '1' },
      { action: 'press', selector: '#u', key: 'End' },
      { action: 'expect_visible', selector: '#h' },
      { action: 'expect_visible', selector: '#nope', present: false, timeout: 300 },
      { action: 'expect_count', selector: 'li', count: 2 },
      { action: 'expect_text', selector: '#w', text: '500', exact: true },
    ],
  }));
  const prev = process.env.DSHV_TEST_SECRET;
  process.env.DSHV_TEST_SECRET = 's3cret-value-xyz';
  try {
    const out = join(dir, 'out');
    const r = run(['--spec', file, '--out', out, '--json']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const report = readFileSync(join(out, 'report.html'), 'utf8');
    assert.ok(!report.includes('s3cret-value-xyz'), 'secret must not appear in the report');
    assert.ok(!r.stdout.includes('s3cret-value-xyz'), 'secret must not appear in stdout');
    delete process.env.DSHV_TEST_SECRET;
    const r2 = run(['--spec', file, '--out', join(dir, 'out2'), '--json']);
    assert.equal(r2.status, 1, 'an unset env var must fail the step');
    assert.match(r2.stdout, /DSHV_TEST_SECRET is not set/);
  } finally {
    if (prev === undefined) delete process.env.DSHV_TEST_SECRET; else process.env.DSHV_TEST_SECRET = prev;
  }
});

test('report has a scope section; AI-drafted specs are flagged, normal specs are not', () => {
  const normalOut = mkdtempSync(join(tmpdir(), 'dshv-t-'));
  const normal = run(['--spec', 'demo/fixed.json', '--out', normalOut]);
  assert.equal(normal.status, 0, normal.stdout + normal.stderr);
  const normalHtml = readFileSync(join(normalOut, 'report.html'), 'utf8');
  assert.match(normalHtml, /what this report does and does not cover/);
  assert.match(normalHtml, /not run: firefox, webkit/);
  assert.ok(!normalHtml.includes('AI-drafted and has not been human-reviewed'));

  const dir = mkdtempSync(join(tmpdir(), 'dshv-ai-'));
  const file = join(dir, 'spec.json');
  writeFileSync(file, JSON.stringify({
    aiDrafted: true,
    steps: [
      { action: 'goto', url: 'data:text/html,' + encodeURIComponent('<h1 id="t">hi</h1>') },
      { action: 'expect_text', selector: '#t', text: 'hi' },
    ],
  }));
  const out = join(dir, 'out');
  const r = run(['--spec', file, '--out', out, '--json']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(readFileSync(join(out, 'report.html'), 'utf8'), /AI-drafted and has not been human-reviewed/);
});

test('--all-browsers runs every engine and reports no inconsistency when all agree', () => {
  const r = run(['--spec', 'demo/fixed.json', '--all-browsers', '--out', mkdtempSync(join(tmpdir(), 'dshv-t-')), '--json']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const out = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.deepEqual(out.specs.map((s) => s.engine).sort(), ['chromium', 'firefox', 'webkit']);
  assert.deepEqual(out.inconsistent, []);
});

test('--all-browsers flags a spec that passes on one engine and fails on another', () => {
  const html = '<h1 id="t"></h1><script>document.getElementById("t").textContent=/Firefox/.test(navigator.userAgent)?"ff":"other"</script>';
  const dir = mkdtempSync(join(tmpdir(), 'dshv-incons-'));
  const file = join(dir, 'spec.json');
  writeFileSync(file, JSON.stringify({
    steps: [
      { action: 'goto', url: 'data:text/html,' + encodeURIComponent(html) },
      { action: 'expect_text', selector: '#t', text: 'ff', exact: true, timeout: 300 },
    ],
  }));
  const r = run(['--spec', file, '--all-browsers', '--out', join(dir, 'out'), '--json']);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  const out = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.equal(out.verdict, 'FAIL');
  assert.equal(out.inconsistent.length, 1);
  assert.match(out.inconsistent[0].detail, /firefox=PASS/);
  assert.match(out.inconsistent[0].detail, /chromium=FAIL/);
});

test('locators: testId, label, role+roleName and byText resolve elements', () => {
  const html = `<label for="u">Name</label><input id="u"><button data-testid="go" onclick="document.getElementById('o').textContent='done'">Go</button><p id="o"></p>`;
  const dir = mkdtempSync(join(tmpdir(), 'dshv-loc-'));
  const file = join(dir, 'spec.json');
  writeFileSync(file, JSON.stringify({
    steps: [
      { action: 'goto', url: 'data:text/html,' + encodeURIComponent(html) },
      { action: 'fill', label: 'Name', text: 'bob' },
      { action: 'expect_value', label: 'Name', value: 'bob' },
      { action: 'click', testId: 'go' },
      { action: 'expect_text', selector: '#o', text: 'done', exact: true },
      { action: 'click', role: 'button', roleName: 'Go' },
      { action: 'expect_visible', byText: 'done' },
    ],
  }));
  const r = run(['--spec', file, '--out', join(dir, 'out'), '--json']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('--json reports per-step durationMs', () => {
  const r = run(['--spec', 'demo/fixed.json', '--out', mkdtempSync(join(tmpdir(), 'dshv-t-')), '--json']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const out = JSON.parse(r.stdout.trim().split('\n').pop());
  const s = out.specs[0];
  assert.equal(s.steps.length, s.total);
  assert.ok(s.steps.every((x) => typeof x.durationMs === 'number' && x.durationMs >= 0));
});

test('expect_response checks status and body of a real network response', () => {
  const site = mkdtempSync(join(tmpdir(), 'dshv-resp-'));
  writeFileSync(join(site, 'index.html'), '<h1>ok</h1><script>fetch("/data.json");fetch("/missing.json")</script>');
  writeFileSync(join(site, 'data.json'), '{"saved":true}');
  const run1 = (steps) => {
    const file = join(site, 'spec-' + Math.random().toString(36).slice(2) + '.json');
    writeFileSync(file, JSON.stringify({ serve: site, steps: [{ action: 'goto', path: '/index.html' }, ...steps] }));
    return run(['--spec', file, '--out', join(site, 'out'), '--json']);
  };
  const good = run1([
    { action: 'expect_response', urlContains: '/data.json', bodyContains: 'saved', timeout: 3000 },
    { action: 'expect_response', urlContains: '/missing.json', status: 404, timeout: 3000 },
  ]);
  assert.equal(good.status, 0, good.stdout + good.stderr);
  const bad = run1([{ action: 'expect_response', urlContains: '/missing.json', timeout: 1000 }]);
  assert.equal(bad.status, 1, 'a 404 must not satisfy the default 2xx expectation');
  const badBody = run1([{ action: 'expect_response', urlContains: '/data.json', bodyContains: 'nope', timeout: 1000 }]);
  assert.equal(badBody.status, 1, 'wrong body must fail');
  const none = run1([{ action: 'expect_response', urlContains: '/never', timeout: 500 }]);
  assert.equal(none.status, 1, 'no matching response must fail');
});

test('environment/config errors exit 2 with verdict ERROR, not 1', () => {
  const r = run(['--spec', 'demo/fixed.json', '--browser', 'nope', '--out', mkdtempSync(join(tmpdir(), 'dshv-t-')), '--json']);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  const out = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.equal(out.verdict, 'ERROR');
  assert.equal(out.specs[0].verdict, 'ERROR');
  assert.ok(out.specs[0].failed.some((f) => f.action === 'infra_error'));
});
