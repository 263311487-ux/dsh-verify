import { test } from 'node:test';
import assert from 'node:assert';
import { convertCodegen, parseLocator, toSpec } from '../scripts/codegen-to-spec.mjs';

test('parseLocator maps each supported locator form', () => {
  assert.deepEqual(parseLocator("getByTestId('x')"), { testId: 'x' });
  assert.deepEqual(parseLocator("getByRole('button', { name: 'Save' })"), { role: 'button', roleName: 'Save' });
  assert.deepEqual(parseLocator("getByRole('link')"), { role: 'link' });
  assert.deepEqual(parseLocator("getByLabel('Email')"), { label: 'Email' });
  assert.deepEqual(parseLocator("getByText('Hi')"), { byText: 'Hi' });
  assert.deepEqual(parseLocator("locator('#a')"), { selector: '#a' });
});

test('parseLocator rejects forms the engine cannot reproduce', () => {
  assert.equal(parseLocator("getByPlaceholder('x')"), null);
  assert.equal(parseLocator("getByRole('button', { name: 'x', exact: true })"), null);
  assert.equal(parseLocator("locator('#a').first()"), null);
});

test('a typical recording converts, repeated clicks merge into count', () => {
  const src = [
    "import { test, expect } from '@playwright/test';",
    "test('test', async ({ page }) => {",
    "  await page.goto('http://localhost:3000/');",
    "  await page.getByRole('button', { name: 'Add' }).click();",
    "  await page.getByRole('button', { name: 'Add' }).click();",
    "  await page.getByLabel('Name').fill('Ann');",
    "  await page.getByLabel('Name').press('Enter');",
    "  await expect(page.getByTestId('count')).toHaveText('2');",
    "});",
  ].join('\n');
  const { steps, skipped } = convertCodegen(src);
  assert.deepEqual(skipped, []);
  assert.deepEqual(steps, [
    { action: 'goto', url: 'http://localhost:3000/' },
    { action: 'click', role: 'button', roleName: 'Add', count: 2 },
    { action: 'fill', label: 'Name', text: 'Ann' },
    { action: 'press', label: 'Name', key: 'Enter' },
    { action: 'expect_text', testId: 'count', text: '2', exact: true },
  ]);
});

test('other actions and assertions map one to one', () => {
  const src = [
    "await page.locator('#a').hover();",
    "await page.locator('#b').check();",
    "await page.locator('#b').uncheck();",
    "await page.locator('#s').selectOption('two');",
    "await page.getByText('Hi').dblclick();",
    "await expect(page.locator('#v')).toBeVisible();",
    "await expect(page.locator('#i')).toHaveValue('7');",
    "await expect(page.locator('#t')).toContainText('ok');",
  ].join('\n');
  const { steps, skipped } = convertCodegen(src);
  assert.deepEqual(skipped, []);
  assert.deepEqual(steps, [
    { action: 'hover', selector: '#a' },
    { action: 'check', selector: '#b' },
    { action: 'check', selector: '#b', checked: false },
    { action: 'select', selector: '#s', value: 'two' },
    { action: 'click', byText: 'Hi', count: 2 },
    { action: 'expect_visible', selector: '#v' },
    { action: 'expect_value', selector: '#i', value: '7' },
    { action: 'expect_text', selector: '#t', text: 'ok' },
  ]);
});

test('library-target assertions (commented out by codegen) are still picked up', () => {
  const { steps } = convertCodegen("// await expect(page.locator('#t')).toBeVisible();");
  assert.deepEqual(steps, [{ action: 'expect_visible', selector: '#t' }]);
});

test('unsupported statements are reported, never rewritten', () => {
  const src = [
    "await page.getByPlaceholder('Search').fill('x');",
    "await page.locator('#a').click({ button: 'right' });",
    "await page.locator('#f').setInputFiles('a.txt');",
    "await expect(page.locator('#t')).toHaveText(/ok/);",
    "await page.goto(url);",
  ].join('\n');
  const { steps, skipped } = convertCodegen(src);
  assert.deepEqual(steps, []);
  assert.equal(skipped.length, 5);
});

// Strings below are the real output of playwright-core 1.62.1 asLocator('javascript', selector),
// captured by a one-off script; they pin the shapes parseLocator relies on.
test('parseLocator handles real asLocator output', () => {
  assert.deepEqual(parseLocator("getByTestId('count')"), { testId: 'count' });
  assert.deepEqual(parseLocator("getByRole('button', { name: 'Add' })"), { role: 'button', roleName: 'Add' });
  assert.deepEqual(parseLocator("getByRole('link')"), { role: 'link' });
  assert.deepEqual(parseLocator("getByLabel('Email')"), { label: 'Email' });
  assert.deepEqual(parseLocator("getByText('Hi')"), { byText: 'Hi' });
  assert.deepEqual(parseLocator("locator('#count-btn')"), { selector: '#count-btn' });
});

test('parseLocator rejects real asLocator output it cannot reproduce', () => {
  assert.equal(parseLocator("getByRole('button', { name: 'Add', exact: true })"), null);
  assert.equal(parseLocator("getByPlaceholder('Search')"), null);
  assert.equal(parseLocator("locator('div').first()"), null);
});

// Captured from Playwright 1.62.1's internal recorder driven by real mouse/keyboard events (headless Chromium).
test('a real recorder session converts cleanly and ignores the teardown lines', () => {
  const src = String.raw`const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({
    headless: false
  });
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto('data:text/html,x');
  await page.getByRole('textbox', { name: 'Name' }).click();
  await page.getByRole('textbox', { name: 'Name' }).fill('Ann');
  await page.getByRole('textbox', { name: 'Name' }).press('Enter');
  await page.getByRole('button', { name: 'Add' }).click();
  await page.getByRole('button', { name: 'Add' }).click();
  await page.getByRole('checkbox', { name: 'Agree' }).check();
  await page.close();

  // ---------------------
  await context.close();
  await browser.close();
})();`;
  const { steps, skipped } = convertCodegen(src);
  assert.deepEqual(skipped, []);
  assert.deepEqual(steps, [
    { action: 'goto', url: 'data:text/html,x' },
    { action: 'click', role: 'textbox', roleName: 'Name' },
    { action: 'fill', role: 'textbox', roleName: 'Name', text: 'Ann' },
    { action: 'press', role: 'textbox', roleName: 'Name', key: 'Enter' },
    { action: 'click', role: 'button', roleName: 'Add', count: 2 },
    { action: 'check', role: 'checkbox', roleName: 'Agree' },
  ]);
});

test('toSpec wraps steps with a title', () => {
  const { spec } = toSpec("await page.goto('http://x/');", { title: 'demo' });
  assert.equal(spec.title, 'demo');
  assert.equal(spec.steps.length, 1);
});
