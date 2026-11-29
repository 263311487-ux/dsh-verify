import { test } from 'node:test';
import assert from 'node:assert';
import { mkdtemp, cp, writeFile, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runOne } from '../bin/verify.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('visual regression: baseline create -> PASS -> page change FAIL -> update baseline PASS', async () => {
  const work = await mkdtemp(join(tmpdir(), 'dshv-vis-'));
  await cp(join(root, 'demo', 'fixed'), join(work, 'site'), { recursive: true });
  const specPath = join(work, 'spec.json');
  const spec = {
    title: 'visual regression test',
    serve: join(work, 'site'),
    steps: [
      { action: 'goto', path: '/index.html' },
      { action: 'expect_screenshot', name: 'home' },
      { action: 'expect_console_errors', present: false },
    ],
  };
  await writeFile(specPath, JSON.stringify(spec));
  const out = join(work, 'out');

  const first = await runOne(specPath, out, {});
  assert.equal(first.ok, true, JSON.stringify(first.failed));
  assert.ok(first.failed.every((f) => f.action !== 'expect_screenshot'));

  const second = await runOne(specPath, out, {});
  assert.equal(second.ok, true, 'no change must pass');
  assert.ok(second.failed.every((f) => f.action !== 'expect_screenshot'));

  // break the page visually: override body background
  await writeFile(join(work, 'site', 'style.css'), '\nbody { background: #ff0000 !important; }\n', { flag: 'a' });
  const third = await runOne(specPath, out, {});
  assert.equal(third.ok, false, 'visual change must fail');
  const fail = third.failed.find((f) => f.action === 'expect_screenshot');
  assert.ok(fail, 'expect_screenshot must be in failures');
  assert.match(fail.detail, /diff/);
  await access(join(out, 'diffs', 'home-diff.png')).then(() => {}, () => assert.fail('diff image missing'));

  // --update-baselines: refresh and pass again
  const fourth = await runOne(specPath, out, { updateBaselines: true });
  assert.equal(fourth.ok, true, 'update-baselines must pass');
  const fifth = await runOne(specPath, out, {});
  assert.equal(fifth.ok, true, 'new baseline must pass again');
});

test('maxDiffPixels catches a small change that the default 1% threshold lets through', async () => {
  const work = await mkdtemp(join(tmpdir(), 'dshv-px-'));
  await cp(join(root, 'demo', 'fixed'), join(work, 'site'), { recursive: true });
  const mk = async (extra) => {
    const p = join(work, 'spec.json');
    await writeFile(p, JSON.stringify({
      title: 'maxDiffPixels test',
      serve: join(work, 'site'),
      steps: [
        { action: 'goto', path: '/index.html' },
        { action: 'expect_screenshot', name: 'home', ...extra },
      ],
    }));
    return p;
  };
  const out = join(work, 'out');
  await runOne(await mk({}), out, {});

  // A small fixed block: far below 1% of the page, but clearly visible.
  await writeFile(join(work, 'site', 'style.css'), '\nbody::after{content:"";position:fixed;top:0;left:0;width:60px;height:60px;background:#ff0000}\n', { flag: 'a' });

  const lenient = await runOne(await mk({}), out, {});
  assert.equal(lenient.ok, true, 'default 1% threshold lets a small change through: ' + JSON.stringify(lenient.failed));

  const strict = await runOne(await mk({ maxDiffPixels: 100 }), out, {});
  assert.equal(strict.ok, false, 'maxDiffPixels must catch it');
  assert.match(strict.failed.find((f) => f.action === 'expect_screenshot').detail, /px/);
});

test('strict baselines: a missing baseline FAILS, and baselineDir is split per browser', async () => {
  const work = await mkdtemp(join(tmpdir(), 'dshv-strict-'));
  await cp(join(root, 'demo', 'fixed'), join(work, 'site'), { recursive: true });
  const specPath = join(work, 'spec.json');
  await writeFile(specPath, JSON.stringify({
    title: 'strict baseline test',
    serve: join(work, 'site'),
    steps: [
      { action: 'goto', path: '/index.html' },
      { action: 'expect_screenshot', name: 'home' },
    ],
  }));
  const out = join(work, 'out');
  const baselineDir = join(work, 'baselines');

  const missing = await runOne(specPath, out, { baselineDir, strictBaselines: true });
  assert.equal(missing.ok, false, 'strict mode must fail when the baseline is missing');
  assert.match(missing.failed.find((f) => f.action === 'expect_screenshot').detail, /baseline missing/);
  await access(join(baselineDir, 'chromium', 'home.png')).then(
    () => assert.fail('strict mode must not create the baseline'), () => {});

  const created = await runOne(specPath, out, { baselineDir, updateBaselines: true });
  assert.equal(created.ok, true);
  await access(join(baselineDir, 'chromium', 'home.png'));

  const again = await runOne(specPath, out, { baselineDir, strictBaselines: true });
  assert.equal(again.ok, true, 'strict mode passes once the baseline exists');
});
