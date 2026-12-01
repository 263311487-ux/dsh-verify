/**
 * Convert `playwright codegen --target javascript` output into a dsh-verify spec.
 * Pure function, no eval: only the fixed call shapes below are matched.
 * Anything else is returned in `skipped` with a reason, never silently rewritten.
 */
const STR = String.raw`'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`+'`(?:[^`\\\\]|\\\\.)*`';
const STR_RE = new RegExp(`^(?:${STR})$`);

function unquote(s) {
  if (!STR_RE.test(s)) return null;
  return s.slice(1, -1).replace(/\\(.)/g, (_, c) => (c === 'n' ? '\n' : c === 't' ? '\t' : c));
}

// Map a locator expression (the part after `page.`) to spec locator fields, or null.
export function parseLocator(src) {
  let m = new RegExp(`^(getByTestId|getByLabel|getByText|locator)\\((${STR})\\)$`).exec(src);
  if (m) {
    const v = unquote(m[2]);
    const key = { getByTestId: 'testId', getByLabel: 'label', getByText: 'byText', locator: 'selector' }[m[1]];
    return v === null ? null : { [key]: v };
  }
  m = new RegExp(`^getByRole\\((${STR})(?:, \\{ name: (${STR}) \\})?\\)$`).exec(src);
  if (m) {
    const role = unquote(m[1]);
    const out = { role };
    if (m[2] !== undefined) out.roleName = unquote(m[2]);
    return out;
  }
  return null; // getByPlaceholder/AltText/Title, exact:true, .filter/.nth/.first chains, ...
}

const sameLoc = (a, b) => ['selector', 'testId', 'role', 'roleName', 'label', 'byText'].every((k) => a[k] === b[k]);

export function convertCodegen(source) {
  const steps = [];
  const skipped = [];
  const skip = (line, reason) => skipped.push({ line, reason });
  const lines = String(source).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  for (const raw of lines) {
    const line = raw.replace(/^\/\/\s*(?=await expect)/, '');
    if (!/^await /.test(line)) continue; // imports, test(...) wrappers, braces, comments
    if (/^await (page\d*|context|browser)\.close\(\);$/.test(line)) continue; // codegen's trailing teardown, not a user action

    let m = /^await page\.goto\((.+)\);$/.exec(line);
    if (m) {
      const url = unquote(m[1]);
      url === null ? skip(raw, 'goto: non-literal url') : steps.push({ action: 'goto', url });
      continue;
    }

    m = /^await expect\(page\.(.+)\)\.(toHaveText|toContainText|toBeVisible|toHaveValue)\((.*)\);$/.exec(line);
    if (m) {
      const l = parseLocator(m[1]);
      if (!l) { skip(raw, 'unsupported locator'); continue; }
      const arg = m[3] === '' ? '' : unquote(m[3]);
      if (m[2] === 'toBeVisible') steps.push({ action: 'expect_visible', ...l });
      else if (arg === null) skip(raw, 'non-literal assertion argument (regex?)');
      else if (m[2] === 'toHaveValue') steps.push({ action: 'expect_value', ...l, value: arg });
      else steps.push({ action: 'expect_text', ...l, text: arg, ...(m[2] === 'toHaveText' ? { exact: true } : {}) });
      continue;
    }

    m = /^await page\.(.+)\.(click|dblclick|hover|check|uncheck|fill|press|selectOption)\((.*)\);$/.exec(line);
    if (!m) { skip(raw, 'unsupported statement'); continue; }
    const [, locSrc, method, args] = m;
    const l = parseLocator(locSrc);
    if (!l) { skip(raw, 'unsupported locator'); continue; }

    if (method === 'click' || method === 'dblclick') {
      if (args.trim() !== '') { skip(raw, 'click options (modifiers/position/button) are not supported'); continue; }
      const n = method === 'dblclick' ? 2 : 1;
      const prev = steps[steps.length - 1];
      if (prev && prev.action === 'click' && sameLoc(prev, l)) prev.count = (prev.count || 1) + n;
      else steps.push({ action: 'click', ...l, ...(n > 1 ? { count: n } : {}) });
    } else if (method === 'hover') {
      args.trim() === '' ? steps.push({ action: 'hover', ...l }) : skip(raw, 'hover position is not supported');
    } else if (method === 'check' || method === 'uncheck') {
      steps.push({ action: 'check', ...l, ...(method === 'uncheck' ? { checked: false } : {}) });
    } else if (method === 'fill' || method === 'press') {
      const v = unquote(args.trim());
      if (v === null) skip(raw, `${method}: non-literal argument`);
      else steps.push(method === 'fill' ? { action: 'fill', ...l, text: v } : { action: 'press', ...l, key: v });
    } else {
      const v = unquote(args.trim());
      v === null ? skip(raw, 'selectOption: only a single string value is supported') : steps.push({ action: 'select', ...l, value: v });
    }
  }
  return { steps, skipped };
}

export function toSpec(source, { title = 'recorded spec' } = {}) {
  const { steps, skipped } = convertCodegen(source);
  return { spec: { title, steps }, skipped };
}
