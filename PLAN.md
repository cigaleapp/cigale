# Plan — Fix failing E2E tests

**PR:** branch `code/fix-failing-e2e-tests-on-a566` → `audio`
**PR:** https://github.com/cigaleapp/cigale/pull/2323 (label `speedy-e2e`)
**Tracked run:** 47457361520 @ `86361084` — failures parsed from
`gh api …/check-runs/<jobId>/annotations` (raw logs/artifacts are
egress-blocked; keep the first summary annotation with the failed list).

## Rules

- Fix **one failing E2E test group at a time**.
- After each fix: commit → push → wait for the PR checks (CI) to re-run
  (~25–30 min; a push cancels the in-progress run).
- Record each group here as **to-fix** and move it to **fixed** once a CI
  run shows it passing.

## Workflow notes

- CI: build (debug) → `playwright.yml` (16 shards).
- Out of scope (pre-existing on `audio`): Lint (39 eslint errors) and
  Check-for-clutter (knip `audio.svelte.ts`).
- Local repro stack (works): `bun run build` → `bun serve.mjs` (0.0.0.0:4173)
  + `measure-crop.mjs` (builds the `basic` state in-context, ~3–5 min; the
  saved-state loading path is flaky — don't rely on it).
- **Layout caveat:** local viewport fonts (sparticuz bundle) ≠ CI (Google
  Fonts). Local change-area ≈ 774×516.25 px; CI ≈ 763.6×510.4 px (back-computed
  from the box-test expected sizes: 40 px box → 327 = 40·6240/763.3,
  20 px → 163 = 20·4160/510.4). Recalibrating CI test values from local
  measurements is risky; verify empirically in CI.
- Heap: `--max-old-space-size=512` crashes the renderer — do not use.
- The wheel `test.fixme` at cropper.spec.js:454 **must keep failing**
  (its 3rd check expects scale 2.75188, unreachable with the 3-event
  `zoomAt(500, 400, 400)` sequence — it would produce 1.91105).

## Awaiting CI

### cropper zoom group (:470, :498, :518) — fix applied, this commit

- **Root cause (confirmed):** audio's `CropSurface.svelte` replaced
  `style:scale={zoom.scale}` + `style:translate="{x}px {y}px"` with
  `style:transform={zoom.cssTransforms()}` (emits `scaleX/scaleY +
  translateX/translateY`, for the audio zoomlock). The tests read
  `i.style.scale` / `i.style.translate` → empty → all three fail. On top
  of that, `zoom.svelte.ts` replaced main's `update()` dx/dy math and
  `pan()` (÷scale) with transform-origin anchor math for **all** cases.
- **Fix:** conditional on `defaultZoomlock` (audio spectrogram keeps
  `transform`): no zoomlock → `style:scale`/`style:translate` (main
  behavior); `update()` no-lock path → main's dx/dy formula; `pan()` no-lock
  path → 1:1 (no ÷scale). Audio anchor math + `maxScale` + keyboard
  centering kept for the zoomlock path.
- **Local measurement** (fixed build, lil-fella, 3 wheel events @ (100,100)):
  `scale 1.728`, translate `(222.94, 139.614)`; with-exif-gps, 2 events @
  (150,150): `(116.113, 76.8878)`. Test expects `(222.94, 139.978)` /
  `(116.113, 77.1078)`. X matches the CI-calibrated values exactly; Y is
  off by 0.36/0.22 px — expected local↔CI layout difference (see caveat);
  the calibrated values come from CI (commit 0c37b693, same math), so CI
  should still land on them. If CI shows a different Y, recalibrate
  cropper.spec.js:505/:512/:521/:528/:533 (precedent: 0c37b693).
- :470 (keyboard) only checks `scale` — fixed by the `style:scale` restore.

## To-fix

### 1. Box-list ordering group (8 cropper tests + Entomoscope) — root cause confirmed

Failing: cropper :212/:223/:233 (clickanddrag), :291/:302/:312 (2-point),
:353/:363 (4-point), and real-protocols :15 (Entomoscope).

- **Root cause (confirmed):** `Boxes.svelte` (audio WIP commit b01c42fa)
  sorts the box list by center x:
  `.toSorted(compareBy((m) => boundingBoxes[m.id].x))`. Main has no sort —
  natural (insertion) order. The fixture's `correct.zip` ships a pre-existing
  crop box on **lil-fella** (obs 3: center x_norm 0.6396, conf 0.9315 →
  1441×1881 px at the original 6240×4160 — the "mystery box"). With the
  sort, a small test box (center x_norm ≈ 0.039) lands at **#1** and the zip
  box at **#2**; the tests expect the new box at #2 (main order) and read
  the zip box instead:
  - CI error 0.7730742539902845 = |327−1441|/1441 (2-point/4-point/drag
    40 px boxes), 0.8299791811242193 = |245−1441|/1441 (30 px drag box).
  - Entomoscope: with the sort, box #1 is the leftmost detection
    (117×149·71%), not the highest-confidence one (399×288·90%); expected
    values were calibrated against natural order = confidence-desc order
    (89.8% … 55.9%).
- **Box creation itself is correct** (locally: 40 px 2-point box → 322×322
  at local width, stable over time).
- **Fix (next commit):** remove `.toSorted(compareBy(…))` from
  `Boxes.svelte` (1 line + the `compareBy` import). No audio e2e test
  depends on the sort (only cropper.spec.js and real-protocols.spec.ts
  reference `Boîte #N`). Restores main order → all 9 tests' expectations
  hold again.

### 2. cropper :247 `dragging outside the crop surface cancels` — root cause confirmed

- **Root cause:** audio moved the debug readout from inside `.change-area`
  (`<code class="debug">`) to a sibling `<div class="debuginfo">`
  (DraggableBoundingBox.svelte:229, positioned absolute top-left of the
  crop surface). Text content is identical. Test locates
  `.change-area .debug` → never found → 5 s timeout.
- **Fix (test-only):** selector `.change-area .debug` → `.debuginfo` at
  cropper.spec.js:250 and :253. The subsequent aria snapshot (1 listitem,
  2 buttons) passed on main with identical list markup, so it should hold.

### 3. capture.spec.ts ×4 (:65, :92, :109, :239) — not diagnosed

- All four fail with `locator.click: Test timeout of 90000ms exceeded`
  (shard 1, job 145474961762); 4 more "did not run" (same describe,
  aborted). The "Prendre des photos" button (import/+page.svelte:132)
  never appears. That page has a 60-line audio diff (media-type
  conditional) — check whether it hides the photo-capture UI in the test
  state.

## Watchlist (passed in run 47457361520 — re-verify on the next run)

- core.spec.ts:27 `basic functionality`
- gallery.spec.ts:130 `deleting an observation does not delete ImageFiles…`
- ECONNREFUSED ::1:4173 infra flakes: modal.spec.js:6, neural.spec.ts:8,
  sidepanel.spec.js:480, sidepanel.spec.js:507 (preview server died
  mid-shard in the first run)

## Fixed

- cropper :85 `should not skip on confirmation keybind` — keybind Space→Enter
  (commit `86361084`), confirmed passing in run 47457361520.
