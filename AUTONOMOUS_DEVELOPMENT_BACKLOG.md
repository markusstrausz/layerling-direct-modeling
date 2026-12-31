# Autonomous Development Backlog

Prioritized work toward reliable direct CAD modeling. Statuses reflect
evidence available on 2026-12-30; partial or blocked items must not be treated
as complete.

| Priority | Task | Status | Exit evidence |
|---|---|---|---|
| P0 | Re-run unit shard 7 | PASS | Latest worktree run passed 193 files, 1,331 tests, two skipped in 719 seconds. |
| P0 | Run unit shard 8 | PASS | Latest worktree run passed 193 files, 1,466 tests, two skipped in 391 seconds. |
| P0 | Continue unverified unit shards 9–16 | PARTIAL | Record complete Vitest summaries; resolve failures or identify reproducible external timeouts without hiding them. |
| P0 | Complete M1.4 feature-recognition acceptance | PARTIAL | Bounded topology cases, independent references, valid solids, two-way Boolean checks, STEP roundtrips, refusal immutability and order variation. |
| P0 | Complete M1.5 independent-feature editing matrix | PARTIAL | Each supported combination preserves unrelated features and passes geometry, Undo/Redo, project persistence and STEP evidence. |
| P1 | Add checked-in browser interaction regressions for direct face editing | NOT STARTED | Exercise selection, preview, numeric input, Apply/Cancel, Undo/Redo, reload and Classic-mode return in an actual browser. |
| P1 | Verify native project save and STEP download/reimport in browser | BLOCKED | Capture actual downloaded files and compare reimported B-Reps; prior browser harness did not capture downloads. |
| P1 | Resolve production build failure in OneDrive environment | BLOCKED | Reproduce and fix `EINVAL: readlink` on `.next` reparse-point outputs, or validate safely in a non-OneDrive checkout without touching user data. |
| P1 | Expand direct planar-face editing to additional non-box B-Reps | PARTIAL | Add one geometry class per test with unique face mapping, preservation checks, valid solid, two-way Boolean equality and STEP roundtrip. Current cylinder-cap proof is not general support. |
| P2 | Broaden feature move/remove, curved-face Pull and face/edge operations | NOT STARTED | Implement only after an unambiguous topology strategy and positive/negative OCCT tests are defined. |
| P2 | Reconcile later roadmap proposals (Sweep, Revolve, sketch projection) with existing milestones | NOT STARTED | Keep scope ordered; do not start these before M1.4/M1.5 acceptance. |
