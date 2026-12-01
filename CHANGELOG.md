# Changelog

## 0.13.3 — 2026-12-01

- Add `dsh-verify check --wait <ms>`: settle time after network idle before the page is judged (default 1000, allowed 1-60000; anything else exits 2). Errors that appear later than this window are still not seen, so raise it for pages that fail late.
- Verification scope: covered by a new test (an error thrown after 3 s is caught with `--wait 4500`; invalid values exit 2) and a manual run against a local page. Pages that need login have not been tried.

## 0.13.2 — 2026-12-01

- Fix: `dsh-verify --version` and `-v` now print the package version; before, `--version` printed the usage text.
- Verification scope: covered by a new test that runs the CLI and compares its output with package.json.

## 0.13.1 — 2026-12-01

- Fix: `dsh-verify check` now fails on an empty page (a body with no visible text, image, canvas, svg, video, iframe or form control). Before, `<body></body>` passed, which contradicted the documented behaviour.
- Fix: `check` exits 2 when the page cannot be loaded at all (navigation fails), as documented; before it exited 1, the same as a page with errors.
- `check` now waits for network idle (at most 5 seconds) before its 1 second settle, so content that arrives shortly after load is judged in its final state. `wait` steps accept `"idle": true` for this.
- Verification scope: covered by new tests (empty page, content rendered after 1.5 s, unreachable server) and a manual re-run against local http pages. Pages that need login, or render only after more than about 6 seconds, have not been tried. `--version` still prints usage instead of the version.

## 0.13.0 — 2026-12-01

- Add `dsh-verify check <url>`: a zero-config smoke check of a running page, no spec needed. It fails on uncaught page errors, console errors, failed or 4xx/5xx requests, or an empty page, and saves a screenshot and report. Exit codes: 0 passed, 1 failed, 2 usage/environment error.
- Verification scope: tested against local http pages only (a clean page and a page with a console error and a 404). Pages that need login, redirect heavily or load slowly have not been tried; the page wait is a fixed 1 second.
- A PASS covers only these generic checks, not app-specific behavior; write a spec for that.
- Docs: the install command no longer pins a version.

## 0.12.0 — 2026-12-01

- Add `dsh-verify record <url>`: opens a Playwright codegen window and converts the recording into a spec (goto, click, fill, hover, press, select, check, simple assertions). Statements that cannot be converted are listed, never silently rewritten. An existing output file is never overwritten.
- Verification scope: the converter is unit-tested and checked against output from Playwright 1.62.1's recorder driven by real input events in headless Chromium. The subprocess path that launches codegen in a headed window has not been verified yet.
- A recording contains no assertions; add `expect_*` steps by hand (a spec without any fails).

## 0.11.0 — 2026-12-01

- Add element locators: testId, role (+ roleName), label, byText in addition to selector.
- Record per-step durationMs in the HTML report and in --json (steps).
- Add expect_response: assert status and body of a real network response.
- Docs: correct default assertion timeout to 5000ms.

## 0.10.0 — 2026-11-29

- Fix: spec globs now work on Windows (paths normalised to `/`, `node_modules`/`.git` skipped).
- Behaviour change: a spec with no `expect_*` step now FAILS; set `"allowNoAssertions": true` for smoke-only specs.
- Add `--ci` (missing screenshot baseline fails) and `--baseline-dir`; baselines are stored per browser.
- Add `maxDiffPixels` for `expect_screenshot`, reported alongside the percentage.
- Exit codes: 0 passed, 1 acceptance failed, 2 environment/config error (`--json` verdict `ERROR`).
- `expect_text`, `expect_class`, `expect_url_contains` now retry until `timeout` (default 5000ms).
- A failed run saves `failure.png` and shows it in the report.
- New actions: `hover`, `press`, `select`, `check`, `expect_visible`, `expect_count`, `expect_value`, `expect_attribute`; `spec.viewport`; `${ENV_VAR}` in `fill`/`select`/`expect_value` (never printed).
- Removed the per-run star prompt from CLI output.
- Tests: symlink test skips on EPERM.

## 0.9.6 — 2026-10-09

Fix the isolated package smoke check to install Chromium for the Playwright version resolved by the consumer. This avoids using a browser revision downloaded for the source lockfile. The runtime browser assertions and starter behavior are unchanged.

## 0.9.5 — published 2026-10-09; superseded by 0.9.6

- Add a safe, local-only `dsh-verify init` starter with a runnable zero-key browser check and an intentional failure fixture.
- Refuse existing init destinations, including empty directories, files, and symlinks.
- Add exact CI/release assertions for the buggy demo and a packed-tarball smoke test.
- Update MCP SDK and compatible transitive dependency overrides; `npm audit` reports zero advisories in the lockfile.
- Clarify bilingual quickstart, report evidence boundaries, and the historical Arena sample limitations.
- Require Node.js 20+ (the Playwright 1.62 runtime does not support Node.js 18); CI exercises Node.js 20 and 22.

The 0.9.5 source release and npm package were published on 2026-10-09. A packed-consumer browser check was subsequently corrected in 0.9.6; use the latest release for new installs.
