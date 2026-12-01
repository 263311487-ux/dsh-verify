#!/usr/bin/env node
// dsh-verify — independent browser acceptance testing for agent deliverables.
// Agents self-test and pass; real browsers tell the truth.
import { chromium, firefox, webkit } from 'playwright';
import { readFile, writeFile, mkdir, readdir, stat } from 'node:fs/promises';
import pngjs from 'pngjs';
const { PNG } = pngjs;
import { createServer } from 'node:http';
import { extname, join, resolve, dirname, basename, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALL_ACTIONS } from './actions.mjs';

const ROOT = dirname(fileURLToPath(import.meta.url));
const HELP = `dsh-verify — independent browser acceptance testing for agent deliverables
Agents self-test and pass. Real browsers tell the truth.

usage: dsh-verify --spec <spec.json|glob> [options]
       dsh-verify init [directory]   create a zero-key starter (new directory only)
       dsh-verify check <url>        zero-config smoke check of a running page (console/network errors, empty page)
       dsh-verify record <url>       click through once in a codegen window; convert it into a spec (unverified against real recordings)

options:
  --spec <file>   JSON acceptance spec; supports globs like "specs/*.json" (required)
  --out <dir>     output dir for report.html + screenshots (default: ./dsh-verify-out)
  --url <url>     target URL; overrides spec.serve / spec.base / step path
  --headed        run with a visible browser
  --browser <b>   chromium | firefox | webkit (default: chromium; overrides spec.browser)
  --update-baselines  refresh screenshot baselines instead of failing
  --baseline-dir <dir>  where baselines live (default: <out>/baselines); one subfolder per browser
  --ci            strict mode: a missing screenshot baseline FAILS instead of being auto-created
  --json          print a machine-readable verdict object to stdout
  --all-browsers  run each spec on chromium, firefox and webkit; engines that disagree are flagged

exit codes: 0 all passed | 1 acceptance failed | 2 environment/config error
  --help          show this help
  --version, -v   print the version

actions:
  ${ALL_ACTIONS.join(' ')}
  (spec.viewport {width,height}; fill/select values support \${ENV_VAR})
  capture_baseline and expect_screenshot are visual regression

docs: https://github.com/263311487-ux/dsh-verify
`;

const MIME = { '.html':'text/html', '.htm':'text/html', '.js':'text/javascript', '.mjs':'text/javascript', '.css':'text/css', '.json':'application/json', '.png':'image/png', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.gif':'image/gif', '.svg':'image/svg+xml', '.ico':'image/x-icon', '.txt':'text/plain', '.md':'text/markdown', '.woff2':'font/woff2', '.pdf':'application/pdf' };

function arg(name, dflt) {
  const i = process.argv.indexOf('--' + name);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : dflt;
}
const has = (name) => process.argv.includes('--' + name);

function esc(s) { return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }

function globToRegExp(glob) {
  let out = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') { i++; if (glob[i + 1] === '/') i++; out += '(?:.*/)?'; }
      else out += '[^/]*';
    } else if (c === '?') out += '[^/]';
    else if ('\\^$.|+()[]{}'.includes(c)) out += '\\' + c;
    else out += c;
  }
  return new RegExp('^' + out + '$');
}

export async function expandSpecPaths(pattern) {
  // Normalise to forward slashes so matching is identical on Windows and POSIX.
  const pat = sep === '\\' ? pattern.replace(/\\/g, '/') : pattern;
  if (!/[*?[]/.test(pat)) return [pattern];
  const rx = globToRegExp(pat);
  const firstMeta = pat.search(/[*?[]/);
  const slash = pat.lastIndexOf('/', firstMeta);
  const root = slash === -1 ? '.' : (slash === 0 ? '/' : pat.slice(0, slash));
  const found = [];
  async function walk(dir) {
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.isDirectory() && (e.name === 'node_modules' || e.name === '.git')) continue;
      const p = dir === '.' ? e.name : (dir.endsWith('/') ? dir + e.name : dir + '/' + e.name);
      if (e.isDirectory()) await walk(p);
      else if (rx.test(p)) found.push(p);
    }
  }
  await walk(root);
  return found.sort();
}

async function serveDir(dir) {
  const root = resolve(dir);
  const server = createServer(async (req, res) => {
    try {
      const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
      let fp = join(root, urlPath);
      if (!fp.startsWith(root)) { res.writeHead(403); return res.end(); }
      let st = await stat(fp).catch(() => null);
      if (st && st.isDirectory()) fp = join(fp, 'index.html');
      const data = await readFile(fp);
      res.writeHead(200, { 'content-type': MIME[extname(fp).toLowerCase()] || 'application/octet-stream' });
      res.end(data);
    } catch {
      res.writeHead(404); res.end('not found');
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

export function comparePng(bufA, bufB, { tolerance = 10 } = {}) {
  const a = PNG.sync.read(bufA);
  const b = PNG.sync.read(bufB);
  if (a.width !== b.width || a.height !== b.height) {
    return { diffRatio: 1, diffPixels: Math.max(a.width * a.height, b.width * b.height), diffPng: null, note: `size ${a.width}x${a.height} vs ${b.width}x${b.height}` };
  }
  let diffPixels = 0;
  const diff = new PNG({ width: a.width, height: a.height });
  const t = Math.max(0, tolerance);
  for (let i = 0; i < a.data.length; i += 4) {
    const delta = Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]);
    if (delta > t * 3) {
      diffPixels++;
      diff.data[i] = 255; diff.data[i + 1] = 0; diff.data[i + 2] = 0; diff.data[i + 3] = 255;
    } else {
      diff.data[i + 3] = 0;
    }
  }
  return { diffRatio: diffPixels / (a.width * a.height), diffPixels, diffPng: PNG.sync.write(diff) };
}

async function snap(page, step) {
  if (step.selector) {
    return loc(page, step).first().screenshot({ fullPage: step.full !== false });
  }
  return page.screenshot({ fullPage: step.full !== false });
}

const BROWSERS = { chromium, firefox, webkit };

// Resolve the target element: selector (CSS) or testId / role (+roleName) / label / byText.
const hasLoc = (s) => !!(s.selector || s.testId || s.role || s.label || s.byText);
function loc(page, s) {
  if (s.testId) return page.getByTestId(s.testId);
  if (s.role) return page.getByRole(s.role, s.roleName ? { name: s.roleName } : {});
  if (s.label) return page.getByLabel(s.label);
  if (s.byText) return page.getByText(s.byText);
  return page.locator(s.selector);
}

// Replace ${NAME} with process.env.NAME at execution time only; the original placeholder
// stays in results/reports so secrets never leak. Unset variables fail by name, never by value.
function expandEnv(s) {
  return String(s).replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, name) => {
    if (process.env[name] === undefined) throw new Error(`environment variable ${name} is not set`);
    return process.env[name];
  });
}

// Retry a boolean check until it holds or the timeout elapses (default 5000ms).
// Each single read gets READ_TIMEOUT so a slow runner (e.g. cold Firefox on Windows CI)
// is not mistaken for missing content.
const DEFAULT_POLL_TIMEOUT = 5000;
const READ_TIMEOUT = 2000;
async function poll(timeoutMs, check) {
  const deadline = Date.now() + (timeoutMs ?? DEFAULT_POLL_TIMEOUT);
  for (;;) {
    if (await check()) return true;
    if (Date.now() >= deadline) return false;
    await new Promise((r) => setTimeout(r, 100));
  }
}

export async function runOne(specPath, outDir, { headed, url, updateBaselines, browser: browserName, baselineDir, strictBaselines } = {}) {
  const spec = JSON.parse(await readFile(specPath, 'utf8'));
  const engineName = browserName || spec.browser || 'chromium';
  const engine = BROWSERS[engineName];
  if (!engine) throw new Error(`unknown browser "${browserName || spec.browser}" (chromium | firefox | webkit)`);
  const served = spec.serve ? await serveDir(spec.serve) : null;
  const base = served ? served.url : (url || spec.base || 'http://localhost');
  const results = [];
  let browser = null;
  // Baselines live per browser so chromium/firefox/webkit never overwrite each other.
  // Default stays <out>/baselines (back-compat); --baseline-dir moves them somewhere committable.
  const baseDir = join(baselineDir ? resolve(baselineDir) : join(outDir, 'baselines'), engineName);
  const strict = !!(strictBaselines || spec.strictBaselines);

  let stepStart = Date.now(); // reset at the start of every step; durationMs is recorded when the step settles
  const fail = (step, msg) => results.push({ ...step, ok: false, detail: msg, durationMs: Date.now() - stepStart });
  const pass = (step, detail) => results.push({ ...step, ok: true, detail: detail || 'ok', durationMs: Date.now() - stepStart });

  let page = null;
  let failureShot = null;
  try {
    browser = await engine.launch({ headless: !headed });
    const vp = spec.viewport || {};
    page = await browser.newPage({ viewport: { width: vp.width || 1280, height: vp.height || 800 } });
    const consoleErrors = [];
    const networkErrors = [];
    page.on('pageerror', (e) => { results.push({ action: 'pageerror', ok: false, detail: String(e) }); });
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
    const responses = []; // every response seen; bodies are read lazily by expect_response
    page.on('response', (r) => {
      responses.push(r);
      if (r.status() >= 400) networkErrors.push(`${r.status()} ${r.url()}`);
    });
    page.on('requestfailed', (r) => { networkErrors.push(`failed ${r.url()}`); });

    for (const step of spec.steps || []) {
      const a = step.action;
      stepStart = Date.now();
      try {
        if (a === 'goto') { await page.goto(step.url || base + (step.path || '/index.html'), { waitUntil: 'load' }); pass(step, page.url()); }
        else if (a === 'wait') {
          if (step.idle) { await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {}); }
          await page.waitForTimeout(step.ms || 500); pass(step, `${step.ms || 500}ms${step.idle ? ' (after network idle, max 5s)' : ''}`);
        }
        else if (a === 'click') {
          const n = step.count || 1;
          for (let i = 0; i < n; i++) { await loc(page, step).first().click(); await page.waitForTimeout(80); }
          pass(step, `${n}x ${step.selector}`);
        }
        else if (a === 'fill') { await loc(page, step).first().fill(expandEnv(step.text)); pass(step, step.selector); }
        else if (a === 'hover') { await loc(page, step).first().hover(); pass(step, step.selector); }
        else if (a === 'press') {
          if (!step.key) fail(step, 'press needs "key"');
          else {
            if (hasLoc(step)) await loc(page, step).first().press(step.key); else await page.keyboard.press(step.key);
            pass(step, `${step.key}${step.selector ? ' on ' + step.selector : ''}`);
          }
        }
        else if (a === 'select') { await loc(page, step).first().selectOption(expandEnv(step.value)); pass(step, `${step.selector} = ${step.value}`); }
        else if (a === 'check') {
          if (step.checked === false) await loc(page, step).first().uncheck(); else await loc(page, step).first().check();
          pass(step, `${step.checked === false ? 'unchecked' : 'checked'} ${step.selector}`);
        }
        else if (a === 'expect_visible') {
          const want = step.present !== false;
          let vis = false;
          const ok = await poll(step.timeout, async () => {
            vis = await loc(page, step).first().isVisible().catch(() => false);
            return vis === want;
          });
          (ok ? pass : fail)(step, `visible=${vis} want ${want}`);
        }
        else if (a === 'expect_not_empty') {
          let info = '';
          const ok = await poll(step.timeout, async () => {
            info = await page.evaluate(() => {
              const b = document.body;
              if (!b) return 'no body';
              if ((b.innerText || '').trim()) return '';
              return b.querySelector('img,canvas,svg,video,iframe,input,button,textarea,select') ? '' : 'body has no visible text or media';
            }).catch(() => 'page not readable');
            return info === '';
          });
          (ok ? pass : fail)(step, ok ? 'page has content' : info);
        }
        else if (a === 'expect_count') {
          if (typeof step.count !== 'number') fail(step, 'expect_count needs a numeric "count"');
          else {
            let n = -1;
            const ok = await poll(step.timeout, async () => { n = await loc(page, step).count(); return n === step.count; });
            (ok ? pass : fail)(step, `count=${n} want ${step.count}`);
          }
        }
        else if (a === 'expect_value') {
          const raw = String(step.value);
          const want = expandEnv(raw);
          const masked = raw !== want; // value came from ${ENV}: never print it
          let v = null;
          const ok = await poll(step.timeout, async () => { v = await loc(page, step).first().inputValue({ timeout: READ_TIMEOUT }).catch(() => null); return v === want; });
          (ok ? pass : fail)(step, masked ? `value ${ok ? 'matches' : 'differs from'} ${raw}` : `value="${v}" want "${raw}"`);
        }
        else if (a === 'expect_attribute') {
          if (!step.name) fail(step, 'expect_attribute needs "name"');
          else {
            let v = null;
            const ok = await poll(step.timeout, async () => {
              v = await loc(page, step).first().getAttribute(step.name, { timeout: READ_TIMEOUT }).catch(() => null);
              return step.value === undefined ? v !== null : v === String(step.value);
            });
            (ok ? pass : fail)(step, `${step.name}="${v}"${step.value !== undefined ? ` want "${step.value}"` : ' want present'}`);
          }
        }
        else if (a === 'expect_text') {
          const target = String(step.text).trim();
          let text = ''; let readErr = '';
          const ok = await poll(step.timeout, async () => {
            text = ((await loc(page, step).first().textContent({ timeout: READ_TIMEOUT }).catch((e) => { readErr = String((e && e.message) || e).split('\n')[0].slice(0, 160); return null; })) || '').trim();
            return step.exact ? text === target : text.includes(target);
          });
          (ok ? pass : fail)(step, ok || text !== '' ? `got "${text}"` : `got "" (element ${step.selector} not readable within ${step.timeout ?? DEFAULT_POLL_TIMEOUT}ms; page may be slow or the selector missing${readErr ? '; last read error: ' + readErr : ''})`);
        }
        else if (a === 'expect_class') {
          const want = step.present !== false;
          let cls = null;
          const ok = await poll(step.timeout, async () => {
            cls = await loc(page, step).first().getAttribute('class', { timeout: READ_TIMEOUT }).catch(() => null);
            const present = String(step.class).split(/\s+/).every((c) => cls && cls.split(/\s+/).includes(c));
            return present === want;
          });
          (ok ? pass : fail)(step, `class="${cls}" want ${want ? 'has' : 'lacks'} "${step.class}"`);
        }
        else if (a === 'capture_style') {
          const val = await loc(page, step).first().evaluate((el, prop) => getComputedStyle(el)[prop], step.prop);
          page.__vars = page.__vars || {}; page.__vars[step.var] = val;
          pass(step, `${step.var} = ${val}`);
        }
        else if (a === 'expect_style_changed') {
          const before = (page.__vars || {})[step.var];
          const now = await loc(page, step).first().evaluate((el, prop) => getComputedStyle(el)[prop], step.prop);
          (before !== now ? pass : fail)(step, `before "${before}" now "${now}"`);
        }
        else if (a === 'expect_url_contains') {
          const ok = await poll(step.timeout, async () => page.url().includes(step.text));
          (ok ? pass : fail)(step, page.url());
        }
        else if (a === 'expect_navigation') {
          if (!step.to) fail(step, 'expect_navigation needs "to"');
          else {
            await page.waitForURL((u) => u.toString().includes(step.to), { timeout: step.timeout || 5000 });
            pass(step, page.url());
          }
        }
        else if (a === 'expect_console_errors') {
          const want = step.present !== false;
          const hasErr = consoleErrors.length > 0;
          (hasErr === want ? pass : fail)(step, hasErr ? consoleErrors.slice(0, 3).join(' | ') : 'no console errors');
        }
        else if (a === 'expect_response') {
          if (!step.urlContains) fail(step, 'expect_response needs "urlContains"');
          else {
            let seen = 'no matching response';
            const ok = await poll(step.timeout, async () => {
              const method = step.method ? String(step.method).toUpperCase() : null;
              const matches = responses.filter((r) => r.url().includes(step.urlContains) && (!method || r.request().method() === method));
              if (matches.length === 0) { seen = 'no matching response'; return false; }
              for (const r of matches) {
                const st = r.status();
                const statusOk = step.status != null ? st === step.status : (st >= 200 && st < 300);
                let bodyOk = true;
                if (step.bodyContains != null) {
                  const body = await r.text().catch(() => null);
                  bodyOk = body !== null && body.includes(String(step.bodyContains));
                }
                seen = `${r.request().method()} ${st} ${r.url()}`;
                if (statusOk && bodyOk) return true;
              }
              return false;
            });
            (ok ? pass : fail)(step, ok ? seen : `${seen} (want ${step.status != null ? 'status ' + step.status : '2xx'}${step.bodyContains != null ? ', body containing the given text' : ''})`);
          }
        }
        else if (a === 'expect_network_errors') {
          const want = step.present !== false;
          const hasErr = networkErrors.length > 0;
          (hasErr === want ? pass : fail)(step, hasErr ? networkErrors.slice(0, 3).join(' | ') : 'no failed requests');
        }
        else if (a === 'screenshot') {
          const png = await page.screenshot({ fullPage: step.full !== false });
          const name = (step.name || `shot-${results.length}`).replace(/[^\w.-]/g, '_');
          await mkdir(outDir, { recursive: true });
          const fp = join(outDir, name + '.png');
          await writeFile(fp, png);
          pass(step, name + '.png');
        }
        else if (a === 'capture_baseline') {
          const png = await snap(page, step);
          const name = (step.name || `baseline-${results.length}`).replace(/[^\w.-]/g, '_');
          await mkdir(baseDir, { recursive: true });
          await writeFile(join(baseDir, name + '.png'), png);
          pass(step, name + '.png');
        }
        else if (a === 'expect_screenshot') {
          const name = (step.name || `shot-${results.length}`).replace(/[^\w.-]/g, '_');
          const basePath = join(baseDir, name + '.png');
          const png = await snap(page, step);
          const exists = await stat(basePath).catch(() => null);
          if (!updateBaselines && !exists && strict) {
            fail(step, `baseline missing: ${basePath} (strict mode; create it with --update-baselines and commit it)`);
          } else if (updateBaselines || !exists) {
            await mkdir(baseDir, { recursive: true });
            await writeFile(basePath, png);
            pass(step, updateBaselines ? 'baseline updated' : 'baseline created');
          } else {
            const base = await readFile(basePath);
            const c = comparePng(base, png, { tolerance: step.tolerance ?? 10 });
            const threshold = step.threshold ?? 0.01;
            const overPixels = step.maxDiffPixels != null && c.diffPixels > step.maxDiffPixels;
            if (c.diffRatio <= threshold && !overPixels) {
              pass(step, `diff ${(c.diffRatio * 100).toFixed(2)}% (${c.diffPixels}px) within limits`);
            } else {
              const diffDir = join(outDir, 'diffs');
              await mkdir(diffDir, { recursive: true });
              const diffRel = 'diffs/' + name + '-diff.png';
              await writeFile(join(outDir, diffRel), c.diffPng || Buffer.from(''));
              fail(step, `diff ${(c.diffRatio * 100).toFixed(2)}% (${c.diffPixels}px) exceeds limit (max ${(threshold * 100).toFixed(2)}%${step.maxDiffPixels != null ? `, ${step.maxDiffPixels}px` : ''}) (${c.note || diffRel})`);
              results[results.length - 1].diff = diffRel;
            }
          }
        }
        else fail(step, `unknown action "${a}"`);
      } catch (e) {
        fail(step, String(e && e.message || e).slice(0, 300));
      }
    }
  } finally {
    // Capture the page state at the moment of failure so the report can show it.
    if (page && results.some((r) => !r.ok)) {
      try {
        await mkdir(outDir, { recursive: true });
        await writeFile(join(outDir, 'failure.png'), await page.screenshot({ fullPage: true, timeout: 5000 }));
        failureShot = 'failure.png';
      } catch {}
    }
    if (browser) await browser.close().catch(() => {});
    if (served) served.close();
  }

  // A spec that asserts nothing proves nothing: refuse to call it a PASS.
  const assertionCount = results.filter((r) => /^expect_/.test(r.action)).length;
  if (assertionCount === 0 && !spec.allowNoAssertions) {
    results.push({ action: 'no_assertions', ok: false, detail: 'spec has no expect_* step, so nothing was verified (set "allowNoAssertions": true to allow a smoke-only spec)' });
  }

  const passed = results.filter((r) => r.ok).length;
  const total = results.length;
  const ok = results.every((r) => r.ok) && total > 0;
  await mkdir(outDir, { recursive: true });

  const rows = results.map((r, i) => {
    const badge = r.ok ? '<span class="b ok">✅</span>' : '<span class="b no">❌</span>';
    const shot = r.action === 'screenshot' && r.ok
      ? `<img class="shot" src="${esc(r.detail)}" alt="${esc(r.detail)}">` : '';
    const diffImg = r.diff
      ? `<img class="shot" src="${esc(r.diff)}" alt="${esc(r.diff)}">` : '';
    return `<div class="row ${r.ok ? 'pass' : 'fail'}">
      ${badge}<div class="meta"><code>${esc(i + 1)}. ${esc(r.action)}</code>
      ${r.selector ? ` <code>${esc(r.selector)}</code>` : ''}
      ${r.text ? ` <code>"${esc(r.text)}"</code>` : ''}
      ${r.class ? ` <code>.${esc(r.class)}</code>` : ''}
      ${r.prop ? ` <code>${esc(r.prop)}</code>` : ''}
      <div class="detail">${esc(r.detail || '')}${r.durationMs != null ? ` <span class="meta">· ${r.durationMs}ms</span>` : ''}</div></div>${shot}${diffImg}</div>`;
  }).join('\n');

  // Scope section: say what this run did NOT check, so PASS is not over-read.
  const allEngines = ['chromium', 'firefox', 'webkit'];
  const vpW = (spec.viewport || {}).width || 1280;
  const vpH = (spec.viewport || {}).height || 800;
  const scopeItems = [
    `浏览器 / browser: ${engineName} (not run: ${allEngines.filter((e) => e !== engineName).join(', ')})`,
    `视口 / viewport: ${vpW}x${vpH} (other sizes not checked)`,
    `断言数 / assertions: ${assertionCount}; only behaviour written in the spec is checked`,
    '未覆盖 / not covered: accessibility, performance, security, interactions outside the spec',
    'PASS 只表示这些断言没发现问题，不证明应用完整 / PASS means these assertions found no problem, not that the app is complete',
  ];
  if (spec.aiDrafted) scopeItems.unshift('⚠ 此 spec 由 AI 起草，未经人工确认 / this spec was AI-drafted and has not been human-reviewed');
  const scopeHtml = `<div class="row" style="display:block"><div class="meta"><code>scope</code> 检查范围 / what this report does and does not cover</div><ul class="detail">${scopeItems.map((s) => `<li>${esc(s)}</li>`).join('')}</ul></div>`;

  const html = `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>dsh-verify report</title>
<style>
body{font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;background:#0f1117;color:#e6e8ee;margin:0;padding:32px;line-height:1.6}
.wrap{max-width:860px;margin:0 auto}
h1{font-size:22px;letter-spacing:.02em}
.banner{border-radius:12px;padding:20px 24px;margin:16px 0 24px;font-size:15px}
.banner.ok{background:rgba(46,160,67,.12);border:1px solid rgba(46,160,67,.4)}
.banner.no{background:rgba(248,81,73,.12);border:1px solid rgba(248,81,73,.4)}
.banner .big{font-size:26px;font-weight:700}
.meta{color:#9aa3b2;font-size:13px}
.row{display:flex;gap:12px;padding:12px 14px;border:1px solid #232838;border-radius:10px;margin-bottom:10px;background:#151923}
.row.pass{border-left:3px solid #2ea043}
.row.fail{border-left:3px solid #f85149}
.b{font-size:16px}
.detail{color:#c9d1d9;margin-top:2px;font-size:13px}
.shot{max-width:100%;border-radius:8px;margin-top:10px;border:1px solid #232838}
.summary{color:#7d8590;font-size:13px;margin-bottom:20px}
code{background:#1c212e;padding:1px 6px;border-radius:5px;font-size:12px}
</style></head><body><div class="wrap">
<h1>dsh-verify · 独立验收报告</h1>
<div class="summary">${esc(spec.title || specPath)} · ${total} 步 · ${passed}/${total} 通过 · ${new Date().toISOString().slice(0,19).replace('T',' ')}</div>
<div class="banner ${ok ? 'ok' : 'no'}"><span class="big">${ok ? '✅ 验收通过' : '❌ 验收未通过'}</span> — Agent 自测不可信，真实浏览器说了算。</div>
${failureShot ? `<div class="row fail"><div class="meta"><code>failure.png</code><div class="detail">页面在失败时的状态 / page state at failure</div></div><img class="shot" src="${failureShot}" alt="failure"></div>` : ''}
${rows}
${scopeHtml}
</div></body></html>`;

  await writeFile(join(outDir, 'report.html'), html);
  const failed = results.filter((r) => !r.ok).map((r) => ({ action: r.action, selector: r.selector || null, detail: r.detail || null }));
  return { name: basename(specPath), ok, passed, total, failed, steps: results.map((r) => ({ action: r.action, ok: r.ok, durationMs: r.durationMs ?? null })), engine: engineName, assertions: assertionCount, aiDrafted: !!spec.aiDrafted, report: join(outDir, 'report.html') };
}

function printFailed(f) {
  for (const x of f) console.log(`  ❌ ${x.action}${x.selector ? ' ' + x.selector : ''}: ${x.detail}`);
}

async function main() {
  if (process.argv[2] === 'init') {
    const { main: initMain } = await import('./init.mjs');
    return initMain(process.argv.slice(3));
  }
  if (process.argv[2] === 'check') {
    const { main: checkMain } = await import('./check.mjs');
    return checkMain(process.argv.slice(3));
  }
  if (process.argv[2] === 'record') {
    const { main: recordMain } = await import('./record.mjs');
    return recordMain(process.argv.slice(3));
  }
  if (process.argv[2] === 'gen') {
    const { main: genMain } = await import('./gen.mjs');
    return genMain();
  }
  if (has('version') || process.argv[2] === '-v') {
    const { readFileSync } = await import('node:fs');
    process.stdout.write(JSON.parse(readFileSync(join(ROOT, '..', 'package.json'), 'utf8')).version + '\n');
    process.exit(0);
  }
  if (has('help')) { process.stdout.write(HELP); process.exit(0); }
  const pattern = arg('spec');
  if (!pattern) { process.stdout.write(HELP); process.exit(2); }
  const specPaths = await expandSpecPaths(pattern);
  if (specPaths.length === 0) { console.error(`no specs matched: ${pattern}`); process.exit(2); }
  const outDir = resolve(arg('out', 'dsh-verify-out'));
  const allBrowsers = has('all-browsers');
  const engines = allBrowsers ? ['chromium', 'firefox', 'webkit'] : [arg('browser')];
  const jobs = specPaths.flatMap((sp) => engines.map((eng) => ({ sp, eng })));
  const multi = jobs.length > 1;
  const results = [];

  for (const { sp, eng } of jobs) {
    let specOut = specPaths.length > 1 ? join(outDir, basename(sp).replace(/\.json$/, '')) : outDir;
    if (allBrowsers) specOut = join(specOut, eng);
    let r;
    try {
      r = await runOne(sp, specOut, { headed: has('headed'), url: arg('url'), updateBaselines: has('update-baselines'), browser: eng, baselineDir: arg('baseline-dir'), strictBaselines: has('ci') });
    } catch (e) {
      // Environment/config problem (browser missing, bad spec JSON, ...): not an acceptance failure.
      r = { name: basename(sp), ok: false, infra: true, passed: 0, total: 0, report: null,
        failed: [{ action: 'infra_error', selector: null, detail: String((e && e.message) || e).split('\n')[0].slice(0, 300) }] };
    }
    r.spec = sp; r.engine = r.engine || eng || 'chromium';
    results.push(r);
    if (multi) {
      console.log(`${r.ok ? '[PASS]' : (r.infra ? '[ERROR]' : '[FAIL]')} ${sp}${allBrowsers ? ' @' + r.engine : ''} (${r.passed}/${r.total})`);
      if (!r.ok) printFailed(r.failed);
    } else {
      console.log(`\ndsh-verify: ${r.ok ? 'PASS' : (r.infra ? 'ERROR' : 'FAIL')} (${r.passed}/${r.total})`);
      if (!r.ok) printFailed(r.failed);
      if (r.report) console.log(`report: ${r.report}`);
    }
  }

  // Cross-engine disagreement: same spec passes on one engine and fails on another.
  const inconsistent = [];
  if (allBrowsers) {
    for (const sp of specPaths) {
      const rs = results.filter((r) => r.spec === sp && !r.infra);
      if (rs.some((r) => r.ok) && rs.some((r) => !r.ok)) {
        const detail = rs.map((r) => `${r.engine}=${r.ok ? 'PASS' : 'FAIL'}`).join(' ');
        inconsistent.push({ spec: sp, detail });
        console.log(`[INCONSISTENT] ${sp}: ${detail} (engines disagree; investigate before trusting any single result)`);
      }
    }
  }
  const allOk = results.length > 0 && results.every((r) => r.ok);
  const hasInfra = results.some((r) => r.infra);
  if (has('json')) {
    process.stdout.write(JSON.stringify({
      verdict: allOk ? 'PASS' : (hasInfra ? 'ERROR' : 'FAIL'),
      inconsistent,
      specs: results.map((r) => ({ name: r.name, engine: r.engine, verdict: r.ok ? 'PASS' : (r.infra ? 'ERROR' : 'FAIL'), passed: r.passed, total: r.total, failed: r.failed, steps: r.steps, report: r.report })),
      passed: results.filter((r) => r.ok).length,
      total: results.length,
    }) + '\n');
  }
  // 0 = all passed, 1 = acceptance failed, 2 = environment/config error (takes precedence).
  process.exit(hasInfra ? 2 : (allOk ? 0 : 1));
}

import { realpathSync } from 'node:fs';
const isMain = process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main().catch((e) => { console.error(e); process.exit(2); });
