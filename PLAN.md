# Plan — Fix failing E2E tests

**PR:** branch `code/fix-failing-e2e-tests-on-a566` → `audio`

## Rules

- Fix **one failing E2E test at a time**.
- After each fix: commit → push → wait for the PR checks (CI) to run again.
- Record each test here as **to-fix** (discovered from CI failures) and move it
  to **fixed** once a CI run shows it passing.

## Workflow notes

- CI: `.github/workflows/check.yml` → build (debug) → `playwright.yml` (16 shards, chromium + webkit for core/perf).
- Failures are reported in the **E2E** job (check name `E2E`) and in the combined
  Playwright report artifact / dev-deployed HTML report (`pr-<N>-reports`).
- A full E2E run takes a while (up to ~25 min test timeout + build before it).

## To-fix

_(none yet — waiting for first CI run to list failures)_

## Fixed

_(none yet)_
