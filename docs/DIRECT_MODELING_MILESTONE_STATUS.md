# Layerling CAD development report

## M1.4 — Feature recognition

- **BASELINE COMMIT:** `36e62d1` (2026-12-28).
- **CURRENT COMMIT:** `36e62d1310dfd35294fdbd1c096c33ae7d8a7d40`; the
  worktree contained substantial uncommitted changes before this milestone.
- **IMPLEMENTED:** read-only recognition of parallel X-, Y- or Z-axis
  through and flat-bottom blind holes in axis-aligned boxes, plus single
  reconstructible equal-distance box chamfers, convex fillets and rectangular
  blind pockets, including tested independent combinations of these features
  and parallel holes. It also recognizes exactly two independent rectangular
  blind pockets despite differing construction and reversed face enumeration;
  and a tested box with two disjoint chamfers with nonparallel face normals.
  These are read-only and do not enable their editing. The worker/service
  exposes serializable dimensions and
  face/edge descriptions; the direct panel shows dimensions and topology
  counts. Ambiguous or unsupported bodies are refused. A separate, explicitly
  requested early M1.5 proof enables a limited multiple-hole edit (below).
- **CHANGED FILES:** `apps/web/src/lib/cadDirectFeatureRecognition.ts`,
  `apps/web/src/lib/cadDirectBoxFeatures.ts`,
  `apps/web/src/lib/geometryOperationService.ts`, `geometryWorker.ts`,
  `geometryWorkerTypes.ts`, `apps/web/src/workers/geometry.worker.ts`,
  `apps/web/src/components/workplane/DirectModelingManipulator.tsx`,
  `apps/web/src/components/LayerlingEditor.tsx`, `apps/web/src/app/globals.css`,
  `apps/web/src/lib/messages.{en,de,cs,nl}.ts`,
  `tests/unit/directChamferManipulator.test.ts`, `tests/unit/geometryWorker.test.ts`,
  `tests/e2e/cadDirectFeatureRecognition.e2e.ts`, `tests/e2e/cadDirectChamfer.e2e.ts`,
  `tests/e2e/directModeling.e2e.ts`,
  `docs/DIRECT_MODELING_FEATURE_ANALYSIS.md`, this report,
  `docs/DIRECT_MODELING_ROADMAP.md` and `docs/DIRECT_MODELING_TEST_MATRIX.md`.
  The existing uncommitted files are not attributed to this milestone.
- **BUILD RESULTS:** TypeScript passed separately. On 2026-12-30 the normal
  single-worker `npm run build` compiled but Next.js's typecheck ran out of
  the configured 2 GB heap. A repeat with `LAYERLING_TYPES_CHECKED=1`
  completed while skipping Next.js's own typecheck. A subsequent normal build
  passed with one worker and a 4 GB heap, including the Next.js typecheck.
  The normal build also passed after the later worker, viewport and
  initialization fixes.
- **UNIT TESTS:** 68 focused tests passed in a serial run; other runs, including
  a serial run, timed out.
- **OCCT TESTS:** 81 tests passed across `cadDirectChamfer.e2e.ts`,
  `cadDirectFeatureRecognition.e2e.ts` and `directModeling.e2e.ts`. Coverage
  includes STEP roundtrips, independently built Boolean references, X/Y/Z
  hole axes, mixed features, simulated reordered face enumeration, collision
  refusal and kernel memory fault propagation. The new recursion was tested
  on chamfer plus fillet with or without a through hole, including simulated
  reversed face and edge enumeration, and a pocket plus chamfer or fillet;
  one intersecting chamfer/fillet case was refused. A subsequent separate test
  also passed for a pocket intersecting a chamfer. The latest combined run
  exposed two regressions in pocket-plus-chamfer/fillet recognition (79 passed,
  2 failed); restoring the one-pocket candidate path while retaining
  two-pocket recognition fixed them. The targeted cases and the full 81-test
  focused run passed afterward.
- **BROWSER TESTS:** PARTIAL. An isolated browser imported a STEP box with a
  through and blind hole, selected a face and inspected both before and after
  translation, Undo/Redo and browser reload. A separate X-axis STEP fixture was
  tested through the same interaction and reload path. Single chamfer, fillet
  and pocket fixtures were inspected; fillet and pocket were inspected again
  after reload, then switched to Classic. A mixed chamfer/hole body was
  recognized again after browser export/reimport of `.lyl` and STEP bytes.
  Those bytes were intercepted in memory because this browser harness did not
  emit download events; no native filesystem save was verified. The actual
  worker versus page fallback was not instrumented.
- **GEOMETRY VALIDATION:** PARTIAL. The supported fixture is a valid,
  positive-volume solid and matches an independently constructed reference
  in both Boolean directions; refusal examples preserve their source.
- **STEP ROUNDTRIP:** PARTIAL. Supported input is recognized after
  export/reimport, including intercepted browser-exported STEP bytes for a
  mixed body; general STEP and export of an edited result are not established.
- **UNDO / REDO:** PARTIAL. Browser Undo/Redo of a 1 mm translation was
  verified with fresh inspection for hole and chamfer bodies; feature-edit
  Undo/Redo was not tested.
  Restored history states were also retrieved directly and compared.
- **PERSISTENCE:** PARTIAL. `.lyl` export/import preserved both tested STEP
  history states with Y- and X-axis holes and individual chamfer, fillet and
  pocket bodies, including bodies with independent holes. Browser reload
  and fresh inspection also worked for fillet and pocket bodies. Browser
  export/reimport of intercepted `.lyl` bytes recognized a mixed body.
  API-level project history tests also inspect restored chamfer/fillet and
  chamfer/pocket states in the sequence 1, 0, 1 and compare B-Reps in both
  directions; this is not browser Undo/Redo.
  Recognition results and handles are not persisted. A native `.lyl` file
  save was not verified: no file was selected in the native save dialog and
  the browser harness emitted no download event even for a trivial download.
- **KNOWN LIMITATIONS:** blind holes are limited to flat-bottom X-, Y- or Z-axis
  holes opening on a box end. Holes with overlapping perpendicular
  projections are rejected even when separated along the axis. Mixed-axis
  holes are refused. Chamfer, fillet and pocket classification is limited to
  reconstructible independent box features, with recursion bounded to three.
  Other same-kind chamfers or fillets, three or more pockets, interacting
  features and general plane/cylinder topology remain unsupported or
  unverified.
  The two-chamfer browser session described below is not a checked-in
  regression; other newer recursive combinations lack equivalent browser
  validation.
  Rotated single
  features and mixed bodies with X/Y/Z-axis holes were tested, not arbitrary
  hole axes or application-level shape rotations. Existing single-feature
  editing remains separate.
- **REGRESSIONS:** the focused unit and OCCT suites passed; a serial full unit
  run terminated after approximately 38 minutes at its 512 MB JavaScript heap
  limit without a final summary. A 1/16 unit shard reported 192 passed test
  files and one failed; the full e2e suite was not run. The shard's
  `designSafety.test.ts` failure was an engine-dependent assertion about the
  number of arguments at which native `Math.max` throws. That assertion was
  removed while retaining the 300,000-vertex application result check; the
  focused test now passes. On 2026-12-30 shard 1/16 passed: 193 test files,
  1,393 tests passed and 8 skipped. This run overlapped the pocket robustness
  change and is not an immutable-source snapshot. Shard 2/16 initially had
  1,238 passing tests, 20 skipped and three guide-test timeouts during a
  concurrent build; all six guide tests passed in a separate run. A second
  shard-2 run with two workers and a 512 MB heap ended with heap exhaustion
  (exit 134), before a final summary; a honeycomb test had failed with its
  own 20-second timeout. That test passed in isolation with one worker. A
  further shard-2 run with one worker and a 1 GB heap passed 193 files,
  1,241 tests, with 20 skipped. Shard 3/16 had 192 passing files, one failing
  file, 1,174 passing tests, one failed test and three skipped. It found two
  direct-modeling Slovenian messages using the wrong form of address. After
  correcting them, all eight address tests passed separately and shard 3
  passed on rerun: 193 files, 1,175 tests and three skipped. Shard 4 passed
  with 193 files, 1,066 tests and five skipped. Shard 5 failed: 190 files
  passed, two failed and one was skipped; 1,521 tests passed, 25 failed and
  five were skipped. Twenty-four failures identify 29 missing message keys
  in 24 languages marked complete. The other failure identified an unsafe
  dynamic import. The import was corrected and its focused tests now pass;
  all 29 messages were added to each affected catalogue. The full shard-5
  rerun passed 192 files, skipped one file, and passed 1,547 tests with five
  skipped. Shard 6 had 192 passing files
  and one failed file, with 1,178 passing tests and one failure: a direct
  preview array was recreated even when no preview was active. The focused
  editor and direct-modeling suites passed after correcting that path; shard 6
  also passed on rerun with 193 files and 1,179 tests.
  Shard 7 had 191 passing files and two failing files; 1,328 tests passed,
  three failed and two were skipped. One failure identified direct tasks
  bypassing the existing Manifold initialization policy; the baseline policy
  was restored and 61 focused worker tests passed. The other two failures
  involved a start-page hook timeout and a subsequent recursion error; the
  full 22-test file passed in isolation. A shard-7 rerun with a longer hook
  timeout had 192 passing files, one failing file, 1,330 passing tests, one
  failure and two skipped. The failure was a vase-pattern test exceeding its
  own 120-second limit; that test passed in isolation. The historical shard
  run failed. A later current-worktree rerun passed all 193 files, with 1,331
  tests passed and two skipped, in 719 seconds.
  Shard 8 subsequently passed on the current worktree with 193 files, 1,466
  tests passed and two skipped in 391 seconds. Shard 9 initially failed a
  brittle source-text assertion because the viewport's `shapes` prop had
  gained a direct-preview branch. The presentation fallback was unchanged;
  the assertion now covers that branch and the fallback, and its focused
  four-test file passed. Shard 9 then passed with 192 files, one skipped,
  1,401 tests passed and 20 skipped in 614.83 seconds. Shard 10 passed with
  193 files, 1,322 tests and two skipped in 786.52 seconds. Shard 11 passed
  with 193 files, 1,446 tests and five skipped in 533.53 seconds; shard 12
  passed with 192 files, 1,532 tests and 14 skipped in 593.58 seconds; shard
  13 passed with 192 files, 1,154 tests and 12 skipped in 649.56 seconds.
  Shard 14 first exposed locale-sensitive `type="number"` fields in the
  direct-modeling controls. Replacing those fields with decimal text inputs
  parsed by the shared measurement parser fixed the focused comma-decimal
  test and number-input policy (10 tests total), and TypeScript passed.
  Shard 14 then passed with 192 files, 1,382 tests and one skipped in 556.35
  seconds. Shard 15 passed with 192 files and 1,241 tests in 462.24 seconds;
  shard 16 passed with 192 files and 1,525 tests in 1,056.55 seconds. The
  shards have run across changing worktree snapshots, so this is not a full
  suite pass on one immutable final source state.
  The full OCCT/service E2E suite was run for
  about 60 minutes and stopped without a summary. The initial
  face-order test failure and correction are recorded in the test matrix.
- **STATUS:** PARTIAL. M1.4 acceptance is not met.
- **NEXT MILESTONE:** M1.4 remains open. M1.5 was started early at the user's
  explicit request, without waiving M1.4 acceptance.

### Stability follow-up, 2026-12-30

Pocket-recognition projected extrema are accumulated without spreading
unbounded vertex lists into JavaScript function calls. A real two-pocket OCCT
solid with repeated vertex handles and an artificial 1,000-argument extrema
limit reproduced a `RangeError` before the change. Afterward the case, all 82
tests across the three focused OCCT suites, and TypeScript passed. Source
validity and Boolean differences in both directions were checked in the new
test. The repeated vertices are a controlled stress test, not a complex STEP
fixture or newly supported topology.

### Two-chamfer follow-up, 2026-12-30

The read-only recognizer now reconstructs the tested eight-planar-face box
with two disjoint chamfers with distinct nonparallel face normals. STEP
roundtrip, independent reverse-construction reference, reversed face and edge
enumeration, feature sizes and handles, positive single-solid validity and
two-way Boolean comparisons passed. Tested three-chamfer, intersecting-pair and
parallel-normal candidate sources were refused unchanged. Project API history states 1, 0, 1 were
inspected after `.lyl` export/import, with both Boolean directions checked.
This is not browser Undo/Redo or native saving, and editing remains disabled.
All 87 tests in the three focused OCCT suites, the TypeScript check and the
normal production build passed. A subsequent targeted service test selected
each chamfer using a rendered triangle and confirmed resize refusal without
changing the input shape.

A scripted browser session on the local production build imported the STEP
fixture and inspected widths 2 and 3 mm, then repeated inspection after reload
and after Undo/Redo of the import. Switching to Classic retained displayed
40 × 30 × 20 mm dimensions. This is not a checked-in browser regression,
feature-edit Undo/Redo, native saving, or a browser-side Boolean comparison.

## M1.5 — Independent feature editing

- **BASELINE / CURRENT COMMIT:** `36e62d1` / `36e62d1` plus uncommitted changes.
- **IMPLEMENTED:** limited edits on recognized STEP boxes: one selected
  through hole among independent parallel through holes, a through hole next
  to a chamfer, a chamfer next to a fillet, or a rectangular blind pocket
  next to a through hole. The selected feature is temporarily removed and
  the original body is reconstructed and compared in both Boolean directions.
  Edited results must be valid single solids and are re-recognized; the
  unchanged feature is checked for geometric preservation. Unsupported and
  interacting cases are refused. Chamfer and pocket probes now return the
  original feature size so that the numeric field and Cancel/Escape restore
  the source dimension rather than zero.
- **CHANGED FILES:** `geometryOperationService.ts`,
  `cadDirectBoxFeatures.ts`, `directModeling.ts`, `LayerlingEditor.tsx`,
  `messages.sl.ts`,
  `tests/e2e/directModeling.e2e.ts`, `tests/unit/geometryWorker.test.ts`,
  the roadmap and test documentation,
  `DIRECT_MODELING_FEATURE_STATUS.md` and `DIREKTMODELLIERUNG_ANLEITUNG.md`.
- **BUILD / UNIT:** TypeScript and 68 focused unit tests passed. The
  normal production build completed on 2026-12-30 including Next.js
  typechecking with one worker and a 4 GB heap, after a 2 GB attempt failed
  at typechecking. The focused OCCT/service run passed 79 tests.
  Following the input fix, TypeScript and 62 focused Worker/manipulator tests
  passed. Four focused OCCT/service tests passed for source dimensions and
  geometry of single and paired chamfer/pocket fixtures, including their
  existing STEP and project checks. The first parallel unit attempt could not start its workers; a
  subsequent serial 30-second-timeout run had three failures after timeouts
  and 59 passes. The later serial run passed with a 180-second timeout.
  A subsequent focused run passed 69 tests across the direct-modeling,
  geometry-worker and manipulator unit suites; the corrected
  `designSafety.test.ts` passed all four tests. A later combined OCCT run
  passed 80 tests across feature recognition, chamfer and direct modeling,
  including the two-pocket positive case and a three-pocket refusal case.
  After the pocket recognition regression was fixed, TypeScript and all 81
  tests across the three focused OCCT suites passed. The full unit run failed
  at its configured heap limit. A shard started before
  the M1.5 code changes completed with 1,392 passed, one failed and eight
  skipped tests. The failed runtime-specific assertion has now been removed;
  shard 1/16 later passed with 1,393 tests passed and 8 skipped, overlapping
  the pocket robustness change. Shard 2 passed on rerun; shard 3 identified
  a Slovenian direct-modeling text failure which passed separately after
  correction. The full unit and e2e suites remain incomplete.
- **TEST A:** a three-hole STEP body had its middle radius increased and
  decreased on X-, Y- and Z-axis STEP fixtures. Both results were valid
  positive-volume solids and matched
  independently constructed reference bodies in both Boolean directions.
  Overlap and touching were refused without changing the source.
- **TESTS B–D:** on selected STEP boxes, a through-hole radius was changed
  beside a chamfer, a chamfer width beside a fillet, and a pocket depth beside
  a through hole. Each was increased and decreased and compared with an
  independently constructed reference in both Boolean directions; invalid
  changes were refused. These are bounded examples, not general support.
- **STEP / PERSISTENCE / UNDO:** project API export/import restored both
  history entries and both matched references in two Boolean directions.
  STEP export and reimport matched an independently exported reference in both
  directions. In an isolated browser context, the middle of three holes was
  selected on the canvas and its diameter changed from 16 to 18 mm. Read-only
  inspection reported 8/18/8 mm after apply, 8/16/8 after Undo, and 8/18/8
  after Redo and reload. The click location was derived from the runtime scene
  and raycaster; this was a scripted session, not a checked-in browser test.
  Separate isolated scripted browser sessions edited B and D: the hole next
  to a chamfer changed from 4 to 6 mm diameter while inspection retained the
  2 mm chamfer; the pocket next to a hole changed from 5 to 7 mm depth while
  inspection retained the 4 mm hole. In each session Undo restored the old
  value and Redo and reload retained the new one. Before the pocket edit the
  numeric field incorrectly displayed 0 rather than the 5 mm source depth.
  After the input fix, a fresh pocket/hole browser session showed 5 mm initially
  and after Cancel and Escape; applying 7 mm showed 5 mm after Undo and 7 mm
  after Redo and reload. A chamfer/fillet session showed chamfer width 2 mm
  initially and after Cancel and Escape; applying 3 mm showed 2 mm after Undo
  and 3 mm after Redo and reload. Inspection after apply and reload reported
  the fillet remained at 3 mm radius. These sessions were not checked-in
  browser regression tests; native saving was not tested. A separate mode switch test kept
  the displayed shape summary unchanged but did not compare the underlying
  B-Rep.
- **SOLID REGRESSION:** six targeted OCCT/service test cases passed after
  explicitly checking that each edited result, each restored history state
  and each STEP-reimported result is valid, has exactly one solid and has
  positive volume. These are the specified bounded fixtures, not a general
  topology proof.
- **WORKER FALLBACK:** face-sketch through-cut fallback now uses the existing
  repairing module loader. A targeted test verifies retry after a transient
  module-load failure and execution with the original inputs. The program
  parts and geometry-worker suites passed 71 tests; five face-sketch OCCT
  tests and TypeScript also passed. The full shard-5 rerun passed after the
  fallback and translation corrections.
- **WORKER INITIALIZATION:** direct geometry tasks again follow the existing
  policy of attempting Manifold initialization before dispatch. The
  initialization/worker suites passed 61 tests, and all 87 focused OCCT
  direct-modeling tests passed afterward. This can add first-use latency;
  performance was not measured.
- **CLASSIC VIEWPORT:** without an active direct preview, the editor now
  passes the existing viewport array instead of recreating it on every
  render. Shard 6's failed reference-identity test reproduced in isolation
  before the correction; the editor and direct-modeling suites then passed
  all 24 focused tests. The shard-6 rerun passed all 1,179 tests in 193 files.
- **LOCAL BROWSER CHECK (2026-12-30):** a temporary box was created at
  100 × 60 × 40 mm. A Z-face move previewed and applied +20 mm, yielding
  120 × 60 × 40 mm; Undo restored the original dimensions, Ctrl+Y restored
  the edited dimensions, reload retained them, and switching back to Classic
  kept the displayed dimensions. The temporary design was deleted. This was
  not a STEP-backed body, a browser-side B-Rep comparison, or a checked-in
  browser regression. A STEP export attempt produced no captured download.
- **NON-BOX FACE PULL REGRESSION:** a STEP-imported cylinder's planar end was
  moved outward and inward through the existing OCCT service. Both results
  passed single-solid validity checks and matched independently constructed
  cylinders in both Boolean directions. The focused `directModeling.e2e.ts`
  file passed all 38 tests afterward. This is a service/OCCT test, not a
  browser interaction test or proof of general non-box topology support.
- **KNOWN LIMITATIONS:** multiple holes must be parallel and axis-aligned.
  The other tested combinations are limited to one independent pair of the
  specified kinds; editing blind holes, arbitrary axes, other combinations,
  interacting features and non-box topology is unsupported. Checked-in
  automated browser interaction and complete regression runs remain outstanding.
  The 29 missing strings have now been added to all 24 affected catalogues.
  `npm run i18n:status` is clean; all 99 language tests and a focused
  five-file regression of 186 tests pass. A full one-worker regression was
  stopped after about 25 minutes without a summary. Shards 7–16 subsequently
  passed at their recorded source states; a single full unit run against the
  final worktree and the full unit regression remain
  unverified. The full OCCT/service E2E command ran for
  about 60 minutes before it was stopped without a summary; this is not a
  browser suite or a pass. The production build is blocked by `EINVAL` while
  Next.js reads reparse-point outputs in the OneDrive `.next` directory;
  TypeScript passed on this source state.
- **STATUS:** PARTIAL. M1.4 and M1.5 acceptance remain unmet; no release.
