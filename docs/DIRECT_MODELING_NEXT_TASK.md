# Direct modeling: next task

## Current state

- First unfinished milestone: **M1.4 — PARTIAL**.
- M1.5 was started early at the user's explicit request and remains **PARTIAL**.
- Baseline/current commit: `36e62d1`; the working tree contains existing,
  uncommitted changes. Preserve them and do not commit as part of this task.
- The implemented recognizer is deliberately limited to box-based features.
  It supports tested parallel axis-aligned through/blind holes, chamfers,
  convex fillets and rectangular blind pockets. Unsupported or ambiguous
  topologies must remain unchanged and be refused.

## Latest verified work

- Corrected an engine-specific unit-test assertion that assumed a fixed
  `Math.max` argument limit. The large-import application result check remains.
- Added OCCT coverage for read-only recognition of exactly two independent
  rectangular pockets and refusal of three pockets; refused source B-Reps
  remain valid and unchanged.
- Removed unbounded vertex-list argument expansion in pocket candidate and
  reconstruction checks. An OCCT regression with repeated vertex handles and
  an artificial extrema argument limit failed before the fix and passed after.
- Added read-only recognition of a tested box with two disjoint chamfers with
  nonparallel face normals, including STEP, reverse topology order, two-way
  Boolean checks and restored project history. Three-chamfer, intersecting
  and parallel-normal examples are refused; editing is not enabled.
- A scripted browser session imported the two-chamfer STEP fixture, inspected
  both widths, repeated inspection after reload and after Undo/Redo of import,
  and switched to Classic. It is not a checked-in regression or browser-side
  B-Rep comparison.
- Latest runs: TypeScript passed; 69 focused unit tests passed; all 87 tests
  across `directModeling.e2e.ts`, `cadDirectChamfer.e2e.ts` and
  `cadDirectFeatureRecognition.e2e.ts` passed serially. The combined run
  initially exposed two pocket-plus-treatment regressions (79 passed, 2
  failed); the single-pocket candidate path was restored without removing the
  exact-two-pocket recognition, and the full focused rerun passed.
- Shard 1/16 passed with 193 files, 1,393 tests passed and 8 skipped; it
  overlapped the latest pocket robustness change. Shard 2/16 initially had
  three 30-second guide-test timeouts while a build ran; its six guide tests
  passed separately. A retry with two workers and a 512 MB heap ended with
  heap exhaustion (exit 134), before a final summary, after a honeycomb test
  with its own 20-second timeout failed. The honeycomb test passed in
  isolation with one worker. Another shard-2 run with one worker and a 1 GB
  heap passed 193 files and 1,241 tests, with 20 skipped. Shard 3/16 had
  192 passing files, one failed file, 1,174 passing tests, one failed test
  and three skipped. Its two direct-modeling Slovenian address strings were
  corrected; all eight address tests passed separately. The shard-3 rerun
  passed 193 files and 1,175 tests, with three skipped. Shard 4 passed 193
  files and 1,066 tests, with five skipped. Shard 5 failed with 190 files
  passed, two failed and one skipped; 1,521 tests passed, 25 failed and five
  skipped. Twenty-four failures are incomplete language catalogues (29
  missing keys each); a separate dynamic-import failure has been fixed and
  verified in focused tests. After adding all translations, the full shard-5
  rerun passed 192 files, skipped one file, and passed 1,547 tests with five
  skipped. Shard 6 had 192 passing files and one failing
  file, with 1,178 tests passed and one failed. Its viewport array identity
  failure reproduced in isolation; a fix passed 24 editor/direct-modeling
  focused tests and the shard-6 rerun passed 1,179 tests in 193 files.
  Shard 7 initially failed with 191 files passed, two failed, 1,328 tests passed, three
  failed and two skipped. The direct-task Manifold initialization policy was
  restored; 61 focused tests passed. The separate start-page file passed all
  22 tests in isolation after a hook timeout and recursion error in the shard.
  A shard-7 rerun with a longer hook timeout had 192 files passed, one failed,
  1,330 tests passed, one failed and two skipped. The remaining failure was a
  vase-pattern test exceeding its own 120-second timeout; it passed in isolation.
  A full shard-7 rerun on 2026-12-30 passed 193 files, 1,331 tests and two
  skipped tests in 719 seconds. Shard 8 passed on 2026-12-30 with 193 files,
  1,466 tests and two skipped tests in 391 seconds. Shards 9–16 have since
  each passed at their recorded worktree snapshots. Shard 14 found and fixed
  locale-sensitive numeric entry in the direct manipulator; its final rerun
  passed along with focused comma-decimal and number-input policy tests.
  Shards 1–8 predate later edits, so a single full run against the final
  worktree remains unverified. The full unit suite previously hit its
  configured 512 MB heap limit.
- Six targeted M1.5 OCCT/service cases passed with explicit single-solid,
  validity and positive-volume checks on edits, restored history and STEP
  roundtrips. TypeScript also passed after the Slovenian text correction.
- The face-sketch page fallback now uses the existing repairing loader; 71
  focused program-parts/worker tests, five face-sketch OCCT tests and a
  subsequent typecheck passed. The missing translations were added and
  reviewed; the full shard-5 rerun passed afterward.
- The viewport keeps its existing array when no direct preview is active.
  The shard-6 rerun and the normal production build passed after both fixes.
- Direct worker tasks again attempt Manifold initialization under the
  existing policy. All 87 focused OCCT direct-modeling tests passed after
  this change, as did the normal production build. First-use performance has
  not been measured.
- The normal production build passed with one worker and a 4 GB heap,
  including Next.js typechecking, after a 2 GB attempt ran out of heap.
  Native `.lyl` file saving and checked-in browser interaction tests remain
  unverified.
- On 2026-12-30, a real local-browser session moved a face on a newly created
  100 × 60 × 40 mm box by +20 mm, verified 120 × 60 × 40 mm, Undo/Redo,
  reload persistence and a return to Classic. The temporary design was
  removed. STEP export was initiated, but the browser harness captured no
  download; this run therefore does not verify STEP roundtrip or native
  file-saving.
- A new service/OCCT test pulls a planar cap of an imported STEP cylinder both
  inward and outward. Both results are valid single solids and match
  independent references in both Boolean directions; all 38 tests in
  `directModeling.e2e.ts` passed. This does not claim general non-box support.
- All 29 missing translations were added to each of the 24 affected
  catalogues, with placeholder parity checked. `npm run i18n:status` reports
  every language complete; the 99 language tests and a five-file 186-test
  focused regression pass. `npm run typecheck` also passes.
- The complete shard-5 rerun passed on 2026-12-30: 192 test files passed,
  one was skipped, 1,547 tests passed, and five were skipped.
- The full one-worker unit run was stopped after about 25 minutes without a
  summary; it must not be reported as passed. Three production build attempts
  failed before compilation with `EINVAL: invalid argument, readlink` on
  ignored `.next` outputs marked `ReparsePoint` in this OneDrive worktree.

## Next recommended task

Continue from the bounded cylinder-face pull proof by testing a second
non-box B-Rep class through STEP import and the existing direct controls; only
expand support when unique face mapping, preservation of unaffected geometry,
solid validity and Boolean equality are verified. Then add checked-in browser
coverage for the real preview/apply/cancel, Undo/Redo, reload and mode-switch
path. Run the full unit suite against a stable final worktree and record
whether it completes; do not count the interrupted full-suite run as a pass.
The full OCCT/service E2E
command was stopped after about 60 minutes without a summary. Verify native
save/export with a captured file and reimport; the
current UI attempt did not capture a STEP download. Investigate
the Next.js build blocker in the OneDrive worktree without deleting user data
or claiming an unverified build. The read-only recognizer still covers only
limited box topology; do not enable editing for its read-only-only cases.
After these gates, continue M1.4 with a narrowly bounded topology combination
and independent reference construction. Require positive and negative OCCT
tests, STEP roundtrip, valid single-solid checks, comparisons in both Boolean
directions, source immutability on refusal, and topology-order variation where
applicable. Keep refusal as the behavior if unique reconstruction cannot be
proven. Do not mark M1.4 PASS or proceed to another milestone until its
acceptance evidence and regression gates are complete.
