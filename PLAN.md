# Plan — Fix failing E2E tests

**PR:** branch `code/fix-failing-e2e-tests-on-a566` → `audio`
**Source of the list:** run 47405621095 @ `0d2772ca` (17 failing tests, 8 shards).

## Rules

- Fix **one failing E2E test at a time**.
- After each fix: commit → push → wait for the PR checks (CI) to run again.
- Record each test here as **to-fix** (discovered from CI failures) and move it
  to **fixed** once a CI run shows it passing.

## Workflow notes

- CI: `.github/workflows/check.yml` → build (debug) → `playwright.yml` (16 shards, chromium + webkit for core/perf).
- Failures are reported in the **E2E** job (check name `E2E`), shard by shard.
- A full E2E run takes a while (up to ~25 min test timeout + build before it).
- Diagnosis without local repro (browser CDNs, HuggingFace and model CDNs are
  egress-blocked here; no container engine):
  `gh api repos/cigaleapp/cigale/check-runs/<jobId>/annotations --paginate`
  gives the Playwright github-reporter failure text (which test, which expect,
  expected vs actual). Raw job logs and artifacts are not reachable.
- Out of scope (pre-existing on `audio`, verified on audio's own run): Lint
  (39 pre-existing eslint errors) and Check for clutter (knip `audio.svelte.ts`).

## To-fix

### 1. cropper.spec.js `should not skip on confirmation keybind` (:85) — **fix applied, awaiting CI**

- **Root cause:** audio branch changed the confirm-and-next shortcut from
  `Space` to `Enter` (`TopbarExtras.svelte`, `defineKeyboardShortcuts`) because
  the new `AudioPlayer.svelte` registers `Space` = play/pause in the same
  `'cropping'` keyboard category. Test still pressed `Space` → navigation never
  happened, `leaf.jpeg` stayed visible. Button-click twin test (:75) passes.
- **Fix (this commit):** test presses `Enter` (cropper.spec.js:90); stale
  `keyboard="Space"` hint on the 'Suivante' button → `keyboard="Enter"`.

### 2. cropper box-size group (7 tests) — not fixed

All seven assert the bounding-box list shows the expected pixel size of a
created box; on audio they all show `1441` px instead:

| line | test |
| ---- | ---- |
| :212 | `should create boxes on mouseup` |
| :223 | `should mark the image as confirmed if image was untouched` (clickanddrag) |
| :233 | `undo/redo` (clickanddrag) |
| :291 | `should create boxes every 2 clicks` |
| :302 | `should mark the image as confirmed if image was untouched` (2point) |
| :312 | `undo/redo` (2point) |
| :353 | `should create boxes every 4 clicks` |

- **Symptom:** every box (30 px drag, 40 px 2-point, 4-point) lists as `1441`
  px. `(W−10)/W × 6240 = 1441` ⇒ fitted image width ≈ **13 px** ⇒ the
  `<img>` client box is ~13×8.67 px in CI, i.e. the crop surface is
  collapsed. Error values 0.83 / 0.77 = 1196/1441 and 1114/1441 confirm the
  list value, not the expectation, is the constant.
- **Open question:** why is the element ~13 px wide in CI when the CSS chain
  (`.layout` flex → `main` 100% → `.media-area` 100% → `.editor` absolute
  100% → CropSurface 100% → img 100%) looks correct, and the passing
  zoom/pan tests imply a ~778×~527 px media area? Paradox: pan test (:498)
  passed with values only reproducible by the **main-branch** zoom formula
  with a normal-sized element, while audio's CropSurface switched
  `style:scale`/`style:translate` to `style:transform={zoom.cssTransforms()}`
  (commit 8a4417a2). Need to re-read what the passing zoom tests actually
  assert, then find the layout regression (suspects: `MediaArea.svelte`
  wrapper nesting/scoped CSS, `{#key cropperSidebarCollapsed}` remount,
  `100lvw` on `.editor`).

### 3. core.spec.ts `basic functionality` (:27) — not fixed

- Crop-tab part passes (detection bbox asserted OK). Fails at line 77:
  `app.loading.wait()` after `tabs.go('classify')` —
  `/Chargement…|Analyse…|En attente/` never becomes visible within 60 s
  (`tests/utils/loading.js:36`).
- **Suspects:** classification never queued on the classify page —
  `queueClassificationsIfReady` / `loadAllClassifModels` path in
  `classify/+page.svelte`; note the model-loading screen text
  "Chargement du modèle de classification" does **not** match the loading
  regex, so if a model load starts instead of a per-item "Analyse…", the wait
  misses it. Also check `classifmodelLoaded` / `enabledClassificationMetadata`.
- Page logic looks identical to main except sound-only changes (diff reviewed).

### 4. gallery.spec.ts `deleting an observation does not delete ImageFiles that appear in other observations` (:130) — not fixed

- Extra observations/images were deleted that should have survived.
- **Bug candidate:** `ensureNoEmptyObservations` in `src/lib/observations.js`
  has a copy-paste bug for sounds: it maps `observation.images` and uses the
  `'Image'` table where it should use `observation.sounds` / `'Sound'`.

### 5. capture.spec.ts (2 tests) — not fixed

- :65 `can snap pics and save them`
- :92 `can review the snapped picks and delete some them save`
- **Symptom:** beforeEach times out (90 s) on
  `getByRole('button', {name: 'Prendre des photos'})` (capture.spec.ts:60) —
  the button never appears.
- Button exists at `import/+page.svelte:132`; that page had a 60-line audio
  diff (new media-type conditional) — check whether a missing/extra condition
  hides the photo-capture UI in the test state.

### 6. real-protocols.spec.ts `Entomoscope @real-protocol` (:15) — not fixed

- Box #1: expected `90%` / `399×288`, got `71%` / `117×149`;
  box #14: expected `56%` / `115×108`, got `83%` / `105×216`.
- "HF model was updated" theory weakened: in the same run, core.spec.ts
  detection values passed **with the expected numbers** (same protocol,
  same model). Re-examine the crop-to-metadata conversion for a real
  regression (e.g. the box-size collapse from group 2 affecting the
  Entomoscope crop flow would produce exactly this kind of mismatch).

### 7. ECONNREFUSED ::1:4173 infra flakes (4 tests) — not fixed

- modal.spec.js:6 `when clicking outside` (issue 469)
- neural.spec.ts:8 `honors infer.neural.output.select for enum metadata` (pr 1751)
- sidepanel.spec.js:480 `can update a string-type metadata`
- sidepanel.spec.js:507 `displays metadata groups`
- Preview server died mid-shard (shards 11 & 15); all four failed with
  `ECONNREFUSED 127.0.0.1:4173`. Expect pass on rerun; if they fail again,
  investigate preview-server stability.

## Fixed

_(none yet)_
