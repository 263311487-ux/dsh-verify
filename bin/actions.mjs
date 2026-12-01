// Single source of truth for dsh-verify actions.
// HELP (verify.mjs), the gen whitelist and prompt (gen.mjs) and the MCP tool description are derived from this list.
// llm: false = not offered to the LLM that drafts specs in `gen`.
export const ACTION_DEFS = [
  { name: 'goto', fields: 'url (absolute) or path', llm: true },
  { name: 'wait', fields: 'ms', llm: true },
  { name: 'click', fields: 'selector, count (optional)', llm: true },
  { name: 'fill', fields: 'selector, text', llm: true },
  { name: 'expect_text', fields: 'selector, text, exact (optional bool)', llm: true },
  { name: 'expect_class', fields: 'selector, class, present (optional bool)', llm: true },
  { name: 'capture_style', fields: 'selector, prop (CSS property, camelCase), var (variable name)', llm: true },
  { name: 'expect_style_changed', fields: 'selector, prop, var (must match a previous capture_style var)', llm: true },
  { name: 'expect_url_contains', fields: 'text', llm: true },
  { name: 'expect_navigation', fields: 'to, timeout (optional ms)', llm: true },
  { name: 'expect_console_errors', fields: 'present (false = assert no console errors; include this)', llm: true },
  { name: 'expect_network_errors', fields: 'present (false = assert no failed requests; include this)', llm: true },
  { name: 'screenshot', fields: 'name', llm: true },
  { name: 'hover', fields: 'selector', llm: true },
  { name: 'press', fields: 'key, selector (optional)', llm: true },
  { name: 'select', fields: 'selector, value', llm: true },
  { name: 'check', fields: 'selector, checked (optional bool)', llm: true },
  { name: 'expect_visible', fields: 'selector, present (optional bool)', llm: true },
  { name: 'expect_count', fields: 'selector, count (number)', llm: true },
  { name: 'expect_value', fields: 'selector, value', llm: true },
  { name: 'expect_attribute', fields: 'selector, name, value (optional)', llm: true },
  { name: 'expect_response', fields: 'urlContains, method (optional), status (optional number; default any 2xx), bodyContains (optional), timeout (optional ms)', llm: true },
  { name: 'expect_not_empty', fields: '(no fields) body has visible text or media; polls until timeout', llm: false },
  { name: 'capture_baseline', fields: 'name, selector (optional)', llm: false },
  { name: 'expect_screenshot', fields: 'name, selector (optional), threshold, maxDiffPixels, tolerance', llm: false },
];

export const ALL_ACTIONS = ACTION_DEFS.map((a) => a.name);
export const LLM_ACTIONS = ACTION_DEFS.filter((a) => a.llm).map((a) => a.name);
export const llmActionLines = () => ACTION_DEFS.filter((a) => a.llm).map((a) => `- ${a.name}: ${a.fields}`).join('\n');
