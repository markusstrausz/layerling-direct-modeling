# Layerling CAD development roadmap

Reference baseline: `36e62d1` (2026-12-28). The current working tree may
contain changes not included in that commit. Milestones proceed in order;
the next milestone normally begins only after the current milestone passes all
applicable acceptance criteria. At the user's explicit request, a limited
M1.5 proof was started early; neither milestone is released.

| Milestone | Priority | Scope | Status |
|---|---|---|---|
| M1.4 | P0 | Topology-aware feature recognition | PARTIAL |
| M1.5 | P0 | Independent editing of multiple features | PARTIAL |
| M1.6 | P1 | Extended holes, chamfers, fillets and pockets | NOT STARTED |
| M1.7 | P1 | Feature move and remove | NOT STARTED |
| M1.8 | P0 | General B-Rep direct modeling | NOT STARTED |
| M1.9 | P1 | Interactive 3D manipulators | NOT STARTED |
| M2.0 | P0 | Robust STEP editing | NOT STARTED |
| M2.1 | P2 | Assemblies and multiple bodies | NOT STARTED |
| M2.2 | P1 | Parametric/direct hybrid modeling | NOT STARTED |
| M3.0 | P0 | Stabilization and CAD release | NOT STARTED |

## Product target: direct CAD editing

The target is a focused direct CAD workflow inspired by DesignSpark Mechanical
and ANSYS SpaceClaim, not feature parity with either product and not ANSYS
Mechanical's simulation workflow. The intended operation families are
context-sensitive face/edge/body selection; pull, move, rotate and extend;
edge treatments; remove/fill; combine and split; numeric dimensions with
preview/apply/cancel; and reliable undo, persistence and STEP roundtrips.
Unsupported topology must be refused rather than approximated or silently
converted to a visual mesh edit.

Today, Layerling has planar-face move/rotate/extend controls and separate
existing edge and face tools, while history-free feature recognition/editing
is restricted to tested box cases. A new OCCT regression verifies that a
planar end of a STEP-imported cylinder can be pulled in or out while retaining
a valid single B-Rep solid and matching an independently constructed cylinder
in both Boolean directions. This bounded proof does not establish general
non-box face reconstruction or product parity. The next expansion must add
geometry classes one at a time with the same validity, preservation,
roundtrip, and refusal checks.

M1.4 currently has a limited, read-only proof for parallel X-, Y- or Z-axis
through and flat-bottom blind holes with disjoint perpendicular projections
on axis-aligned boxes, plus individual reconstructible box chamfers, convex
fillets and rectangular blind pockets. Tested independent combinations include
each with parallel holes, chamfer plus fillet with or without a through hole,
and pocket plus chamfer or fillet. Exactly two independent rectangular
pockets are recognized read-only after STEP import despite reversed face
enumeration. A tested box with two independent, nonparallel-normal chamfers is
also recognized read-only; neither case enables their editing. A read-only editor
action exposes dimensions and topology counts for supported STEP-backed bodies;
it does not itself enable multiple-feature editing. A separate limited M1.5
operations cover selected independent box combinations: multiple parallel
through holes, a hole with a chamfer, a chamfer with a fillet, and a pocket
with a through hole. Other mixed-feature edits are refused.
Three or more pockets, other same-kind chamfer or fillet combinations, more complex
feature combinations,
general plane/cylinder classification, ambiguity handling across more topology, and the
remaining acceptance evidence are outstanding. Details and actual results:
[analysis](DIRECT_MODELING_FEATURE_ANALYSIS.md),
[test matrix](DIRECT_MODELING_TEST_MATRIX.md) and
[milestone status](DIRECT_MODELING_MILESTONE_STATUS.md).

Latest follow-up: all 16 OCCT/service shards passed on one copied source
snapshot (601 files, 5,495 tests). All 16 unit shards have passing results on
that copy (21,401 passed, 99 skipped), with full-shard retries after initial
failures in shards 9, 11 and 13. The normal production build passed outside
OneDrive with one build CPU and a 4 GB Node heap, including Next.js
typechecking. SHA-256 comparison found no differences in 6,874 tracked and
non-ignored untracked files between copy and source after the runs; the copy
shared the existing `node_modules` via a junction. These results do not prove
the untested geometry classes or idiomatic translations. The original
OneDrive `.next` build error remains unresolved in place.

M1.4 stability follow-up: pocket recognition no longer passes unbounded
vertex lists as arguments to JavaScript extrema. A controlled OCCT regression
test covers the argument-limit failure mode; it does not extend the supported
topology classes. Four unit shards and the normal production build passed.
Shard 3 found a Slovenian direct-modeling address failure; its test passed
after correction, as did its full rerun. Six targeted
M1.5 OCCT cases passed with explicit single-solid checks on edits, restored
project history and STEP reimports. Full regression and other acceptance
evidence remain outstanding. Shard 5 initially failed on missing translations
in 24 complete language catalogues and a face-sketch import; after the strings
and import fix, its full rerun passed with 1,547 tests and five skipped.
Shard 6 exposed unnecessary viewport-array recreation;
the corrected path passed focused editor tests and the full shard rerun.
Shard 7 failed on worker initialization and two start-page tests; both
affected test files passed separately after restoring the worker policy. A shard-7 rerun then failed on an unrelated vase-test timeout; that test
passed in isolation. Later current-worktree reruns passed shard 7 with 193
files, 1,331 tests and two skipped tests in 719 seconds, and shard 8 with 193
files, 1,466 tests and two skipped tests in 391 seconds. Shard 9 initially
exposed a stale source-text assertion for the viewport's shape prop; after
updating it to cover the direct-preview branch and presentation fallback, the
focused four-test file passed and shard 9 passed (192 files, one skipped;
1,401 passed, 20 skipped) in 614.83 seconds. Shard 10 passed (193 files,
1,322 tests and two skipped) in 786.52 seconds. Shards 11–13 also passed
(1,446/5, 1,532/14 and 1,154/12 tests passed/skipped). Shard 14 exposed
locale-sensitive number fields in direct modeling; decimal text inputs using
the shared parser passed focused tests and TypeScript, and its rerun passed
with 192 files, 1,382 tests and one skipped. Shard 15 passed 192 files and
1,241 tests; shard 16 passed 192 files and 1,525 tests. The latest full unit
coverage includes passing results for all 16 shards (21,401 passed, 99
skipped), including reruns of load-sensitive shards and the French-language
fix. Those earlier runs span pre- and post-fix states; the later copied-source
run is recorded above.
The full OCCT/service suite likewise has passing results for all 16 shards
(601 files, 5,495 tests). The initial shard 16 run found Windows-1252 bytes
decoded as C1 controls. A focused four-case test and the complete shard 16
passed after correcting the fallback; shards 1–15 were not rerun afterward.
That refers to the earlier run; the later copied-source run is recorded above.
This Vitest suite uses a Node environment and does not replace browser tests.

On 2026-12-30, the exact box acceptance was exercised in the development
browser with Width/Length/Height 100/60/40 mm: `Box — X-face`, numeric preview
and Apply +20 mm produced 120 × 60 × 40 mm. Undo/Redo, return to Classic and
reload persistence were verified; the temporary design was deleted. A checked-in
Playwright regression now covers that workflow, Escape cancellation, LYL
download fallback, a mocked File System Access write path, and STEP download
plus UI reimport. The actual downloaded STEP bytes are loaded by OCCT and
checked for a valid single solid, 120 × 60 × 40 mm bounds, 288,000 mm³ volume,
and two-way Boolean equality against an independently built box.
`npm run test:browser` passed 1/1. The picker/write test double verifies that
the application writes non-empty bytes, supplies a `.lyl` filename and then
reopens those bytes as a new design through the mocked open picker. A separate
Edge InPrivate test used native OS save/open dialogs and reopened a 20 × 20 ×
20 mm box. The focused OCCT acceptance test passed 1 case (37 skipped),
checking valid single-solid bounds, volume, history and STEP roundtrip; it is
not a full-suite result. The latest translation/address suites passed 107/107,
all 28 catalogues remain structurally complete, and a targeted scan found no
literal `?` replacements in direct-modeling, face-sketch or through-cut
strings. Idiomatic wording still needs locale-owner review. The latest
`npm run typecheck`, `git diff --check` and `npm run test:browser` passed
(1/1). A `STATIC_EXPORT=true npm run build` compiled and exported using the
separate `.next-export` directory. This does not resolve the normal production
build blocker: earlier `npm run build` attempts encountered `EINVAL` reading
reparse-point files under `.next` in the OneDrive worktree; the later normal
build outside OneDrive passed as described above. M1.4 and M1.5 remain PARTIAL.
