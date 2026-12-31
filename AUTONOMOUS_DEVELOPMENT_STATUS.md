# Autonomous Development Status

Updated: 2026-12-31

## Repository

- Branch: `main`
- HEAD: `36e62d1310dfd35294fdbd1c096c33ae7d8a7d40`
- Reference baseline: `36e62d1`
- Working tree: contains extensive uncommitted work from earlier development,
  plus the current test/documentation updates. Do not reset or commit it as a
  whole.

## Current state

- M1.4 topology-aware feature recognition: **PARTIAL**.
- M1.5 independent feature editing: **PARTIAL**; limited proof was started
  early at the user's request.
- No later milestone is released or declared complete.
- Product target: direct CAD editing inspired by DesignSpark Mechanical and
  ANSYS SpaceClaim; this does not imply ANSYS simulation functionality or full
  product parity. See `docs/DIRECT_MODELING_ROADMAP.md`.

## Existing browser regression

Added `tests/browser/directModeling.spec.ts` and a `test:browser` command. The
Playwright run covers X-face selection, numeric preview, Escape cancellation,
Apply, Undo/Redo, Classic mode, reload persistence, LYL download fallback,
File System Access writing through a mocked picker/handle, and STEP download
plus UI reimport. It checks the captured `.lyl` write bytes and suggested name,
then reopens those saved bytes through the mocked open picker and verifies the
restored design's 120 mm width. It does not exercise a native OS picker. The
actual STEP download is loaded by OCCT and checked as a valid single solid
with 120 × 60 × 40 mm bounds, 288,000 mm³ volume, and two-way Boolean equality
against an independently built box. That check validates the downloaded file,
not the B-Rep resulting from the editor's subsequent reimport. A separate OCCT
regression moves the planar end face of a STEP-imported cylinder inward and
outward, checks valid single solids and independent two-way Boolean equality,
and verifies project history plus STEP roundtrip.

## Verified results

- A later non-OneDrive source copy passed the normal `npm run build` with
  `LAYERLING_BUILD_CPUS=1`, a 4 GB Node heap and Next.js typechecking.
- On the same copied source, all 16 OCCT/service E2E shards passed (601 files,
  5,495 tests), and all 16 unit shards have passing results (21,401 passed,
  99 skipped). Unit shards 9, 11 and 13 first failed and passed on complete
  shard retry without source changes. Details are in the test matrix.
  The copy shared the existing `node_modules` via a junction. SHA-256
  comparison after the runs found no content differences in 6,874 tracked
  and non-ignored untracked files between source and copy.
- After fetching `origin`, `main` and its upstream had 0 commits ahead and
  0 behind. The worktree remains uncommitted; no push or release was made.
  The existing uncommitted work predates part of the development, and its
  ownership cannot be reliably established from `git status` alone.
- The cylinder-pull test passed.
- All 38 tests in `tests/e2e/directModeling.e2e.ts` passed after the change.
- `npm run typecheck` passed.
- `npm run i18n:status` reports 28/28 complete catalogues; the 99 language
  tests passed.
- Unit shard 5 passed on rerun: 192 test files passed, one skipped, 1,547
  tests passed and five skipped.
- Unit shard 7 passed on rerun against the current worktree: 193 files passed,
  1,331 tests passed, two skipped; duration 719 seconds.
- Unit shard 8 passed on the current worktree: 193 files passed, 1,466 tests
  passed, two skipped; duration 391 seconds.
- Unit shard 9 initially found a stale source-text assertion in the
  presentation-selection test. The assertion now covers the direct-preview
  branch and presentation fallback; its focused four tests passed, then shard
  9 passed with 192 files, one skipped file, 1,401 tests passed and 20 skipped
  in 614.83 seconds.
- Unit shard 10 passed: 193 files, 1,322 tests passed and two skipped in
  786.52 seconds.
- Unit shards 11–13 passed: respectively 193 files/1,446 tests/5 skipped,
  192 files/1,532 tests/14 skipped and 192 files/1,154 tests/12 skipped.
- Shard 14 exposed locale-sensitive `type="number"` fields in direct
  modeling. These fields now use decimal text entry and the shared
  `parseMeasurementInput` parser. The comma-decimal regression and the
  number-input policy passed (10 focused tests), TypeScript passed, and the
  full shard rerun passed with 192 files, 1,382 tests and one skipped.
- Unit shard 15 passed: 192 files and 1,241 tests.
- Unit shard 16 passed: 192 files and 1,525 tests.
- The focused five-file unit group passed 186 tests.
- The focused box-acceptance OCCT/service test was rerun by name on 2026-12-30:
  1 passed and 37 skipped in `directModeling.e2e.ts`. The other 37 cases were
  not rerun in that invocation.
- On 2026-12-30, the exact box acceptance was repeated in the development
  browser: set Width/Length/Height to 100/60/40 mm, select `Box — X-face`,
  preview and apply +20 mm, verify 120 × 60 × 40 mm, Undo to 100, Redo to 120,
  switch to Classic, reload, and confirm the dimensions persist. The temporary
  design was deleted afterward.
- `npm run test:browser` passed 1/1 on 2026-12-30. It exercises the same
  preview/cancel/apply/history/reload path, captures a non-empty `.lyl`
  download, writes and reopens `.lyl` bytes through mocked File System Access
  picker/handle APIs, and captures/imports the STEP through the editor. OCCT
  verifies the actual STEP download's valid single-solid B-Rep, dimensions,
  volume, and two-way Boolean equality against an independent reference box.
- `npm run typecheck` passed after the browser regression update. A separate
  TypeScript 5.8 check of `tests/browser/directModeling.spec.ts` passed with
  `--module ESNext --moduleResolution bundler`.
- On 2026-12-30, Edge InPrivate completed a native `.lyl` save/open roundtrip:
  the reopened 20 × 20 × 20 mm box appeared in the editor. The native save
  dialog rejected the protected Temp folder; Downloads worked.
- All 16 unit-test shards have passing results across the run and targeted
  retries: 21,401 passed, 99 skipped. Shard 3 passed after correcting the
  French direct-modeling strings; load-sensitive shards 7, 11 and 12 passed
  on individual reruns.
- All 16 OCCT/service E2E shards have passing results: 601 files and 5,495
  tests. Shard 16 initially exposed a Windows-1252 decoding defect; the
  focused four-case STEP-name test and shard 16 passed after the fix.
- The latest `npm run test:browser` passed 1/1; `npm run typecheck` passed.
  The French language/address suites passed 107/107, and
  `npm run i18n:status` reports 28/28 complete catalogues.
- After the final translation repairs, the language/address suites passed
  107/107 again, the catalogues remained complete, and a targeted scan found
  no literal `?` replacements in `directModeling`, `faceSketch` or
  `sketch.throughCut` strings. `git diff --check` passed.
- The latest browser regression passed 1/1, including preview/cancel/apply,
  Undo/Redo, Classic mode, reload persistence, project write/reopen and STEP
  download checks. `STATIC_EXPORT=true npm run build` compiled and exported
  successfully through the isolated `.next-export` directory.

## Open blockers and limits

- All unit shards have passing results on the same copied source, but three
  initial shard failures required complete retries. The dependency directory
  was shared with the source worktree, not independently frozen; skipped tests
  and the initial failures are not counted as passes.
- The exact X-face box acceptance has been exercised manually and in the
  checked-in Playwright regression. The downloaded STEP B-Rep is OCCT-checked,
  but the B-Rep after the editor's STEP reimport is not compared with the
  source. The native OS picker roundtrip was tested manually in Edge InPrivate;
  automated File System Access coverage still uses a test double.
- Translation catalogues are structurally complete, and the targeted
  direct-modeling/face-sketch/through-cut scan no longer finds literal `?`
  replacements. Idiomatic wording is not independently verified and should
  still receive locale-owner review.
- `npm run dev -- --port 3411` stopped in its `predev` guide-generation step
  with `EBUSY` while unlinking an existing generated guide page. For the manual
  run, Next.js was started directly after the OCCT/Manifold assets had already
  been staged; this bypassed guide regeneration and is not a code test result.
- Three normal production build attempts in the OneDrive worktree failed
  before compilation with `EINVAL: invalid argument, readlink` on generated
  Next.js reparse-point outputs. A normal build passed on the non-OneDrive
  copy, but this does not repair the original OneDrive path.
- The new cylinder proof verifies one planar-face operation on one STEP shape.
  It does not establish general non-box topology support.

## Next task

Investigate the three intermittent unit-test failures and the OneDrive
`.next` reparse-point build issue. Obtain locale-owner review and expand the
bounded M1.4/M1.5 topology and editing matrix with validity, preservation,
refusal, persistence and STEP evidence. Keep both milestones PARTIAL and do
not release while their acceptance criteria remain unmet. Separate intended
changes from any unrelated pre-existing work before committing.
