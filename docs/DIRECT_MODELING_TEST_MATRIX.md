# Direct modeling test matrix

M1.4 run on 2026-12-29 against commit `36e62d1` plus the existing and new
uncommitted changes. Results below do not describe a clean baseline run.

| Check | Status | Evidence / limits |
|---|---|---|
| TypeScript | PASS | `npm run typecheck` passed. |
| Translations | PASS (structural and encoding checks); wording PARTIAL | `npm run i18n:status` reports all 28 catalogues complete at 9,572/9,572 sentences and 19/19 guide chapters. `formOfAddress.test.ts` and `i18nLanguages.test.ts` passed 107/107. A follow-up search found no literal question-mark replacements in `directModeling`, `faceSketch` or `sketch.throughCut` strings. Structural and encoding checks do not establish idiomatic wording; locale-owner review remains useful. |
| Focused unit regressions | PASS | On 2026-12-30, 186 tests across `i18nLanguages.test.ts`, `gp37-d6-program-parts.test.ts`, `geometryWorker.test.ts`, `directModeling.test.ts` and `directChamferManipulator.test.ts` passed serially. The latest language/address run passed 107/107. Earlier, 68 tests passed in the direct chamfer, worker and direct-modeling suites. The UI test covers stale results, refusal and error display; worker dispatch is tested with a fake worker. |
| Focused OCCT suites | PASS | On 2026-12-30, 87 tests passed in `cadDirectFeatureRecognition.e2e.ts`, `cadDirectChamfer.e2e.ts` and `directModeling.e2e.ts`, serially. After adding a non-box face-pull regression, the full `directModeling.e2e.ts` file passed 38/38; its new cylinder case verified inward and outward movement, valid single solids and independent two-way Boolean equality. The box acceptance test was rerun by name on 2026-12-30 and passed (1 passed, 37 skipped); this was not a fresh full-file run. This is not the full project suite. |
| Full OCCT/service E2E suite | PASS on copied source snapshot | All 16 serial shards passed on the same non-OneDrive copy: 601 test files and 5,495 tests. `tests/vitest.e2e.config.ts` runs in Node; this is not browser automation. |
| Multiple features | PARTIAL | Parallel X-, Y- or Z-axis through/blind holes can coexist with an independent chamfer, convex fillet or rectangular pocket. STEP tests cover a chamfer plus fillet with or without a through hole, a pocket plus chamfer or fillet, exactly two independent pockets and two independent chamfers with nonparallel face normals. Both Boolean directions are compared; for the two chamfers and chamfer/fillet references, construction order differs and reversed face/edge enumeration was simulated. Other same-kind edge treatments and combinations are not established. |
| Topology and rejection | PARTIAL | Parallel holes and restricted box chamfer, convex fillet and rectangular blind pocket are recognized. Exactly two independent rectangular blind pockets are read-only recognized after STEP import despite differing construction order and reversed face enumeration. The tested three-pocket, three-chamfer, intersecting-chamfer and parallel-normal chamfer bodies are refused and remain valid single solids unchanged in both Boolean directions. Intersections between holes and treatments, one intersecting chamfer/fillet example, one intersecting chamfer/pocket example, L-shaped pockets and a boss are also refused. Prior tests cover side-breaking, nonparallel, non-box, tilted-hole, overlapping, counterbored and enclosed-cavity cases. Kernel memory faults propagate. General ambiguity remains unsupported. |
| Solid and volume | PARTIAL | Recognizer validates a positive-volume single solid and its reconstructed reference. Tests verify validity and positive source volume for the supported fixture; this is not a general validation proof. |
| Two-way Boolean equality | PARTIAL | The recognizer compares reconstruction against source in both directions. The positive test independently rebuilds a reference; negative tests compare the source to a STEP snapshot before and after recognition. |
| STEP | PARTIAL | Positive hole and chamfer/fillet/pocket tests, including mixed bodies, export/import input before recognition and compare independent references in both Boolean directions. Browser-exported STEP bytes for a chamfer/hole body were intercepted and reimported into an isolated context; fresh inspection found both features. The Playwright acceptance test captures the moved box's actual STEP download and loads those bytes in OCCT, checking a valid single solid, 120 × 60 × 40 mm bounds, volume 288,000 mm³, and two-way Boolean equality to an independently constructed box; it then imports the same STEP through the editor. This validates the downloaded B-Rep, not the editor's reimported B-Rep. `npm run test:browser` passed 1/1 with these checks. The focused Node acceptance test separately checks a valid single solid, bounds, volume, history, and STEP roundtrip (1 passed, 37 skipped in the latest targeted run). General STEP topology remains partial. |
| Undo/redo | PARTIAL | Isolated browser tests translated hole and chamfer STEP bodies by 1 mm; Undo restored X from 11 to 10 and Ctrl+Y restored X to 11. A fresh inspection recognized the chamfer after redo. This tests translation, not undoing feature edits. OCCT tests retrieve restored history entries directly. |
| Project persistence | PARTIAL | `.lyl` project API export/import preserves tested hole and mixed-feature history states; restored B-Reps match both Boolean directions. API tests inspect restored history in the order 1, 0, 1 for chamfer plus fillet, chamfer plus pocket, and two independent chamfers. Browser reload retained individual fillet and pocket bodies. On 2026-12-30, a local development-browser run configured a box to Width 100, Length 60, Height 40 mm, selected `Box — X-face`, previewed and applied +20 mm, and observed 120 × 60 × 40 mm. Undo restored Width 100; Ctrl+Y restored Width 120; Classic mode retained the dimensions; after reload and reselection, the browser still showed 120 × 60 × 40 mm. The checked-in Playwright regression verifies reload persistence and mocked File System Access write/re-open. A separate Edge InPrivate native-picker roundtrip saved and reopened a `.lyl` file; the reopened 20 × 20 × 20 mm box appeared in the editor. The native picker run is a smoke test, not the 100 × 60 × 40 mm acceptance. |
| Browser/worker integration | PARTIAL | Scripted sessions inspected X/Y-axis holes, single chamfer/fillet/pocket bodies and a mixed chamfer/hole body. The latter was recognized after instrumented browser `.lyl` and STEP export/reimport. Fillet/pocket were re-inspected after reload and switched to Classic. A local production browser session imported the two-chamfer STEP fixture, reported 2 and 3 mm, and re-inspected after reload and after Undo/Redo of the import; Classic retained displayed 40 × 30 × 20 mm dimensions. On 2026-12-30, the exact box acceptance was exercised manually: Width 100, Length 60, Height 40 mm; select `Box — X-face`; numeric +20 mm preview and Apply produced 120 × 60 × 40 mm; Undo/Redo, Classic switch and reload preserved the expected dimensions. The checked-in `tests/browser/directModeling.spec.ts` covers that interaction, Escape cancellation, `.lyl` fallback, mocked picker write/re-open and STEP download/reimport; `npm run test:browser` passed 1/1. The actual downloaded STEP is OCCT-checked as a valid single-solid B-Rep with expected bounds, volume and two-way Boolean equality. Native Edge InPrivate save/open pickers also completed a `.lyl` roundtrip. A mocked worker test checks dispatch; actual worker versus page fallback was not instrumented. |
| Production build | PASS outside OneDrive; OneDrive path BLOCKED | Normal `npm run build` passed in the non-OneDrive copy with `LAYERLING_BUILD_CPUS=1` and a 4 GB Node heap, including Next.js typechecking. Earlier normal builds in the OneDrive worktree failed with `EINVAL: invalid argument, readlink` on `.next` reparse points; the successful external build does not fix that original path. |
| Full regression suite | PASS with retries on copied source snapshot | All 16 unit shards have passing results on the same copied source: 21,401 passed and 99 skipped. Shards 9, 11 and 13 initially failed and passed on full-shard retry; see below. All 16 E2E shards passed on the same copied source: 601 files, 5,495 tests. This is not a clean first-attempt unit run and skipped tests are not passes. |

## Latest verification run (2026-12-30–31)

### Copied-source regression and normal build

- The working tree at `36e62d1` plus its uncommitted changes was copied
  outside OneDrive. The copy used the existing `node_modules` through a
  junction; dependencies were not an independent installation or frozen
  copy. SHA-256 comparison of 6,874 Git-tracked and non-ignored untracked
  files found no content differences between source and copy after the runs.
  The copied source itself was not edited between test shards.
- All 16 unit shards have passing results (21,401 passed, 99 skipped). The
  first run of shard 9 had one 5-second timeout in
  `gp33-120-colors-off-the-page.test.ts`; shard 11 had one
  `loadedManifoldRuntime()` null assertion in
  `gp33-129-drawn-after-fault.test.ts`; shard 13 had one 5-second timeout in
  `testsAreCrossPlatform.test.ts`. Each complete shard passed on retry without
  source changes. The first two affected files passed in an isolated combined
  run; `testsAreCrossPlatform.test.ts` timed out again in that run before its
  full-shard retry passed. These failures are not erased by the retries.
- All 16 serial OCCT/service E2E shards passed: 601 files, 5,495 tests.
- Normal `npm run build` passed outside OneDrive with one build CPU and a
  4 GB Node heap, including Next.js typechecking. The original OneDrive
  `.next` reparse-point error remains unresolved in place.

### Follow-up after translation repairs

- The targeted language/address tests passed 107/107; `npm run i18n:status`
  reports all 28 catalogues complete (9,572/9,572 entries, 19/19 guide
  chapters). A targeted search found no literal `?` replacements in
  `directModeling`, `faceSketch` or `sketch.throughCut` strings.
- `npm run typecheck` and `git diff --check` passed.
- `npm run test:browser` passed 1/1, exercising face selection, preview,
  cancellation, apply, Undo/Redo, Classic mode, reload persistence, project
  write/reopen and STEP download checks.
- `STATIC_EXPORT=true npm run build` compiled and exported successfully to the
  separate `.next-export` directory. This is not a normal `.next` production
  build; the OneDrive reparse-point blocker remains for that path.

### Earlier verification history

- Native picker: Edge InPrivate saved a `.lyl` project through the OS save
  dialog and reopened it through the OS open dialog. The reopened 20 × 20 ×
  20 mm box appeared in the editor. Saving under the protected Temp folder was
  rejected by Edge; Downloads worked. The test file was created solely for
  this check.
- Unit tests: all 16 shards passed across the run and targeted retries,
  totalling 21,401 passed and 99 skipped. Shard 3 passed after the French
  translation repair; shards 7, 11 and 12 passed when rerun individually
  after load-sensitive failures. These results do not represent one unchanged
  source snapshot.
- OCCT/service tests: all 16 shards have a passing result (601 files, 5,495
  tests). Shard 16 first exposed Windows-1252 bytes decoded as C1 controls;
  after the decoder fix, the four focused STEP-name cases and shard 16 passed.
  Shards 1–15 were not rerun after that isolated decoder change.
- `npm run test:browser` passed 1/1 after the decoder fix; `npm run typecheck`
  passed. The focused language/address tests passed 107/107, and
  `npm run i18n:status` reported all 28 catalogues complete.
- Translation wording is not fully validated: literal `?` replacements were
  found in direct-modeling translations in several non-French catalogues.

The earlier full unit run exhausted its 512 MB heap before a summary. Shard
1 passed 193 files, 1,393 tests and eight skipped, overlapping the pocket
robustness change. Shard 2 initially passed 192 files and 1,238 tests with
three guide-test timeouts and 20 skipped while a build ran; all six guide
tests passed separately. A two-worker retry with a 512 MB heap exhausted
memory (exit 134) after a honeycomb test with its own 20-second limit failed;
that test passed in isolation. A one-worker retry with a 1 GB heap passed 193
files and 1,241 tests, with 20 skipped.

Shard 3 initially had 192 files passed, one failed, 1,174 tests passed, one
failed and three skipped because two Slovenian direct-modeling messages used
the wrong address form. After correction, the eight address tests and shard 3
(193 files, 1,175 tests and three skipped) passed. Shard 4 passed 193 files
and 1,066 tests, with five skipped. These runs are not all on a single
immutable source snapshot.

Shard 5 had 190 files passed, two failed and one skipped; 1,521 tests passed,
25 failed and five were skipped. Twenty-four failures reported 29 missing
direct-modeling/face-sketch keys in each of 24 complete language catalogues.
Those translations have since been added with placeholder checks; the
language-status command is clean and its 99-test suite passes. The other
failure found an unprotected face-sketch import; after correction, 71 focused
program-parts/worker tests and five face-sketch OCCT tests passed. A later
five-file run passed 186 tests. On 2026-12-30 the complete shard-5 rerun
passed 192 files, skipped one file, and passed 1,547 tests with five skipped.

Shard 6 initially had 192 files passed, one failed, 1,178 tests passed and
one failed: the editor recreated its viewport array without a direct preview.
The failure reproduced in isolation. The correction passed 24 focused
editor/direct-modeling tests and shard 6 passed on rerun with 193 files and
1,179 tests.

Shard 7 had 191 files passed and two failed; 1,328 tests passed, three failed
and two were skipped. A worker policy assertion failed because direct tasks
bypassed Manifold initialization; restoring the baseline initialization
policy passed 61 focused tests. A start-page test had a 10-second setup-hook
timeout and another subsequently reported recursive calls to a storage spy;
the entire 22-test file passed in isolation. A shard-7 rerun with a longer
hook timeout had 192 files passed, one failed, 1,330 tests passed, one failed
and two skipped. A vase-pattern test exceeded its own 120-second limit; that
test passed in isolation. The historical shard run remained failed; a later
current-worktree rerun passed all 193 files, with 1,331 tests passed and two
skipped, in 719 seconds.
Shard 8 passed on the current worktree with 193 files, 1,466 tests passed and
two skipped in 391 seconds.
Shard 9 initially failed one source-text assertion in
`audit-gp17-08-presentation-keeps-selection.test.ts`: the viewport's
`shapes` prop had gained a direct-preview branch, while the test still expected
the old exact expression. The presentation fallback behavior was unchanged.
The assertion now checks both the preview gate and the presentation fallback;
the focused file passed all four tests, and shard 9 then passed with 192 files,
one skipped file, 1,401 tests passed and 20 skipped in 614.83 seconds.
Shard 10 passed with 193 files, 1,322 tests passed and two skipped in 786.52
seconds. Shard 11 passed with 193 files, 1,446 tests passed and five skipped
in 533.53 seconds; shard 12 passed with 192 files, 1,532 tests passed and 14
skipped in 593.58 seconds; shard 13 passed with 192 files, 1,154 tests
passed and 12 skipped in 649.56 seconds.

Shard 14 first failed `noNumberInputs.test.ts`: the direct-modeling
manipulator introduced `type="number"` fields, which reject decimal marks
according to the browser locale. These direct-edit fields now use text inputs
with decimal keyboards and the shared `parseMeasurementInput` parser,
including the range previews. A focused comma-decimal hole-diameter test and
the number-input rule passed (10 tests), as did TypeScript. Shard 14 then
passed with 192 files, 1,382 tests and one skipped in 556.35 seconds. Shard 15
passed with 192 files and 1,241 tests in 462.24 seconds; shard 16 passed with
192 files and 1,525 tests in 1,056.55 seconds. Shard runs 1–8 predate some
later edits, so a single clean full-suite pass against the final worktree is
still outstanding.

The first combined OCCT run failed because reversing only the construction
sequence did not actually reverse OCCT's face enumeration. The test was
corrected to reverse the enumerated faces explicitly; the subsequent combined
run passed. This does not claim that STEP import naturally reordered them.

The earlier follow-up test demonstrated refusal of Y-up input. After adding
Y-axis support it instead verifies recognition of both restored history
states. The new X-axis tests initially failed against the earlier recognizer,
which explicitly refused X-axis cylinders; they passed after the extension.
Several earlier unit runs timed out, including a serial run; the latest serial
run passed all 68 tests with a 30-second test timeout. In this follow-up a
5-second-limit run timed out on three worker tests and one subsequent test
failed after those timeouts; the 30-second serial rerun passed all 68.
Native `.lyl` save/open was subsequently exercised through Edge InPrivate
native dialogs, as described above. Browser export/reimport of intercepted
`.lyl` and STEP bytes was also exercised.
The first new recursive-history test compared normalized imported STEP geometry
against the original unnormalized coordinates and failed; after comparing both
in the imported coordinate frame, the targeted and focused suite passed.

A later combined OCCT run exposed a regression in pocket-plus-chamfer/fillet
recognition after adding the two-pocket case: 79 tests passed and 2 failed.
The no-cylinder branch had been narrowed to exactly two pocket candidates.
Restoring the one-candidate case while retaining the two-candidate case fixed
the regression; the six targeted cases passed, followed by all 81 tests in the
three focused OCCT suites. TypeScript passed again after the correction.

On 2026-12-30 an OCCT regression test expanded the existing vertex handles of
a real two-pocket solid and imposed a simulated 1,000-argument limit on
`Math.min`/`Math.max`. It reproduced a `RangeError` before incremental extrema
were implemented, then passed along with all 82 focused OCCT tests and the
TypeScript check. The test checks source validity and both Boolean difference
directions; it does not prove support for a real complex STEP topology.

## M1.5 early proof

| Check | Status | Evidence / limits |
|---|---|---|
| Three independent holes | PARTIAL | The middle through-hole radius was increased and decreased in STEP boxes with three X-, Y- and Z-axis holes. Both resulting solids and independent reference bodies matched in both Boolean directions. The original shape stayed unchanged. |
| Hole/chamfer, chamfer/fillet, pocket/hole | PARTIAL | The requested feature was increased and decreased in each selected STEP box; independent references built in the opposite order matched in both Boolean directions. Invalid values were refused without mutation. |
| Refusal | PARTIAL | Zero, touching, overlapping and side-breaking hole radii and invalid chamfer/pocket sizes were refused. A through hole alongside a blind hole was also refused; no model mutation was observed. |
| Project / STEP | PARTIAL | For all four cases, project API history states and STEP export/reimport matched their references in both Boolean directions. Six targeted OCCT/service cases passed with explicit validity, single-solid and positive-volume checks on edited results, restored history states and STEP reimports. Native saving was not tested; browser Undo/Redo was checked only in the scripted sessions described below. |
| Browser | PARTIAL | Isolated scripted sessions edited three holes (8/16/8 → 8/18/8 mm), a hole beside a chamfer (4 → 6 mm diameter, chamfer 2 mm unchanged), and a pocket beside a hole (5 → 7 mm depth, hole 4 mm unchanged). Inspection confirmed Undo, Redo and reload in each case. The pocket input initially displayed 0 instead of 5 mm. After correcting that input, fresh sessions confirmed source values and Cancel/Escape for pocket 5 mm and chamfer 2 mm, then apply, Undo, Redo and reload (pocket 5 → 7 mm; chamfer 2 → 3 mm beside a 3 mm fillet). Inspection confirmed the fillet radius remained 3 mm after apply and reload. These sessions are not checked-in browser regression tests; native saving and browser-side Boolean comparison remain unverified. A separate Direct → Classic switch retained the displayed shape summary, not a B-Rep comparison. |
| Regressions | PARTIAL | Typecheck, 69 focused direct-modeling/worker/manipulator unit tests, all four `designSafety.test.ts` tests, and subsequent focused OCCT runs passed. The first combined run after adding two-pocket recognition exposed two pocket-plus-treatment regressions (79 passed, 2 failed); after correction, all 81 tests across the three focused OCCT suites passed. After the later vertex-limit fix, 82 focused OCCT tests passed. An initial parallel unit run could not start its workers, and a serial run with a 30-second timeout reported 59 passes and three failures following timeouts; the serial rerun passed with a 180-second timeout. A later shard and normal production build passed as described above; full regression remains incomplete. |
| Face-sketch worker fallback | PASS | After shard 5 exposed a bare dynamic import, the fallback was changed to use `loadRepairing`. A transient-load-failure retry is covered; 71 focused program-parts/worker tests, five face-sketch OCCT tests and TypeScript passed. The translation issue was separate and has since been fixed; the full shard-5 rerun passed. Full regression remains incomplete. |
| Other combinations | NOT TESTED | General feature editing, non-box bodies and further combinations remain outstanding. |
