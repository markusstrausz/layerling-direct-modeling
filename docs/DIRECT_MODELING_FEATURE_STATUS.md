# Feature-aware direct modeling: status

Baseline recorded on 2026-12-28 at commit `36e62d1`.

## Implemented in this phase

- Bestandsanalyse: `DIRECT_MODELING_FEATURE_ANALYSIS.md`.
- `cadDirectBoxFeatures.ts` provides kernel-level operations for resizing a
  single equal-distance chamfer on a rectangular box. It uses `defeature`,
  tests possible recovered edges by reconstructing the original with
  `chamfer`, and compares both Boolean differences before accepting a
  unique match. It then validates the new solid and expected volume.
- The same reconstruction and comparison approach supports one constant-radius
  convex box-edge fillet. It also supports one contained cylindrical through
  hole, reconstructing the original with an analytic cylinder before changing
  its radius. Blind holes, side-wall breakouts and more complex feature layouts
  are refused.
- One rectangular blind pocket can have its depth changed by picking its
  bottom face. Its four neighboring walls are removed to reconstruct the box,
  and the original pocket is rebuilt and compared in both Boolean directions
  before a new depth is accepted. Breakthroughs and other layouts are refused.
- The direct-modeling editor probes a selected, unscaled STEP-backed face
  in the geometry worker. On recognition it exposes a numeric chamfer width,
  fillet radius, through-hole radius or pocket depth using the preview, apply
  and cancel flow. The resulting STEP text uses the existing history and save
  paths.
- Feature editing is restricted to the single features described above.
  Scaled, mirrored, rotated-as-an-object, grouped, locked, history-based or
  otherwise modified shapes are refused. Bodies rotated within their STEP
  geometry are tested by the kernel routines for chamfers, holes and pockets.
  There is no feature angle or removal operation. Recognized single fillets
  and through holes can also be dragged as described below.
- No OCCT API was added or changed.
- STEP and stored B-Rep face selection now uses OCCT's already oriented
  surface normals and refuses stale or ambiguous selections rather than
  guessing from the dominant axis.
- Move, extend and rotate refuse STEP or stored B-Rep geometry if the
  displayed shape has been scaled relative to the stored geometry.
- For six-plane solids with straight edges, STEP/stored B-Rep face rotation
  uses the same neutral planes as primitive box rotation and interprets the
  requested angle as an increment from the current face angle. It refuses
  unsupported face orientations and a target draft angle of zero (OCCT's
  zero-angle draft left the existing face unchanged). Other solids are
  conservatively refused by this rotation path.

## Existing functionality, with restrictions

Layerling already has planar direct-face operations, an edge modifier,
history-based editing of some recorded edge treatments, STEP import/export,
and editor history and project persistence. These are not evidence of
history-free editing of existing STEP features. Details and risks are in
the analysis document.

The direct-mode panel also offers the existing **Sketch from face** tool.
Activating it discards any direct-operation preview and selection; click the
desired face again to start its sketch. Esc cancels face picking. The tool
uses Layerling's existing face-outline workflow: on rounded surfaces it may
use a shallow section rather than a planar face outline. For a sketch truly
lying on a face, pick a planar face.

Face sketches offer **Cut through all** for unlocked boxes and single exact
CAD/STEP bodies. It cuts only the source body inward along the face normal.
The filled sketch regions are the cutter: remove the automatically projected
outer outline if only an inner closed contour should be cut out. The result
is a validated single STEP-backed B-Rep and is a single undoable history step;
unsupported, unchanged, fully consumed or disconnected results are refused.
The original parametric shape is replaced by the resulting CAD body.

For a recognized STEP-backed single box fillet or contained through hole,
click the curved face, wait for recognition, then drag that face in the
viewport. The value is a fillet radius or a hole diameter, and can also be
entered numerically. Dragging opposite to the face normal increases the
radius. Apply commits the validated B-Rep as one history step; Esc discards
the preview. Apply or cancel before starting another drag. This does not add
support for arbitrary fillets, blind holes, general mixed features, scaled or
object-rotated STEP bodies. An explicitly limited multi-hole case also permits
resizing one of several independent parallel through holes in an axis-aligned
STEP box; touching, overlapping and side-breaking results are refused.
Selected independent box pairs also support resizing a through hole beside a
chamfer, a chamfer beside a fillet, and pocket depth beside a through hole.
Other combinations and interacting features remain unsupported.

## Tested

- TypeScript typecheck: passed.
- Direct-modeling unit tests: 11 passed.
- Focused direct-modeling and feature OCCT suites: 33 passed.
- Focused OCCT tests cover STEP-derived box chamfers, fillets and through
  holes and pockets, symmetric differences against expected solids, STEP export/reimport,
  rotated STEP geometry and rejection of unsupported inputs.
- The picked-face STEP service test checks the selected face, sequential
  2→4→1 mm edits, stale/scaled/ordinary-face rejection, the unchanged
  source, history serialization and STEP export. Existing extension
  regression and the contextual-control unit test also pass.
  The permitted browser retry on 2026-12-28 exercised selection, worker
  previews, Apply, Undo, Redo, browser persistence and STEP export for the
  four supported feature types; see the detailed results below.
- Rotation and selection regression tests cover both signs on all six STEP box faces,
  compared with primitive results using Boolean differences in both directions;
  successive 5° and 3° rotations on each face compared with an 8° rotation;
  rejection of stale selections, scaled geometry and exact zero target angle;
  outward moves on all six faces; and a reversed STEP chamfer face with a
  negative normal. A +X then +Z rotation has also been checked against the
  analytic volume and containment of the original solid.
- The fillet and hole service tests include selection from a tessellated
  triangle, project history serialization and STEP export. The pocket service
  test covers repeated changes, project history and STEP export. These are not a
  general feature-preservation test. Other
  different-face combinations, rotations with chamfers/fillets and arbitrary
  imported topology are not established by these comparisons.

Face-sketch through-cut tests cover a valid solid and its volume, rejection
of a non-intersecting cutter, a rotated face, translated and changed result
bounds, project/history serialization and STEP export. A manual browser
check created a square through-cut on a translated box, exercised Undo and
Redo, and confirmed the visible cut and position after a page reload.
Browser STEP download and external project-file restore were not tested for
this new operation.

Manual browser checks on copies of the existing STEP fixtures dragged a hole
from 10 to 8 mm diameter and a fillet from 5 to 5.5 mm radius. The hole edit
was applied and its B-Rep states checked through Undo and Redo; Esc restored
the fillet preview before it was dragged again and applied. Focused OCCT tests
also check valid solids, history/project serialization and STEP round-trips
for these feature operations. The drag itself is not an automated browser test.

## Browser retry on 2026-12-28

Tests used the already shared browser page at `http://localhost:3010/`, not a
new isolated storage context. Separate, explicitly named test designs kept
existing designs untouched.

- Acceptance box: dimensions along X/Y/Z were 100/40/60 mm (the editor uses Y
  for height). Clicking the X end face and entering +20 mm produced the
  expected 120 x 60 x 40 mm box. Apply, the actual Undo and Redo buttons, and
  switching back to Classic preserved the expected dimensions. Returning to
  the dashboard, reopening the design and reloading the page retained them.
- The actual browser STEP export was captured from its download link without
  changing the download flow and reimported with OCCT. It contained one valid
  solid with volume 288000 mm3 and dimensions 120/60/40 mm.
- Each feature fixture was generated as STEP, submitted through the editor's
  file input, selected by clicking the viewport and changed numerically.
  The contextual feature control and worker preview led to an enabled Apply
  button. Exported geometry was reimported after Apply, Undo and Redo, and
  again after a full page reload of the saved design.

| Feature on a 100 x 60 x 40 mm box | Change | Volume after Apply / Redo / reload (mm3) | Volume after Undo (mm3) |
| --- | --- | --- | --- |
| One equal-distance edge chamfer, length 60 mm | 10 to 5 mm | 239250 | 237000 |
| One convex edge fillet, length 60 mm | radius 10 to 5 mm | 239678.09724509562 | 238712.38898038506 |
| One contained cylindrical through hole, height 40 mm | radius 10 to 5 mm | 236858.40734641007 | 227433.62938564038 |
| One rectangular blind pocket, area 600 mm2 | depth 10 to 15 mm | 231000 | 234000 |

All exported states in the table contained exactly one valid solid, and their
volumes agreed with the analytic formulas. ESC reset the pocket preview to
zero and disabled Apply before the subsequent successful edit.

These are manual browser checks, not a new automated browser regression suite.
They do not establish complete highlighting of curved faces, arbitrary
topology support, general mouse-drag editing, browser rotation/extension workflows,
external file restore or server-side saving. Persistence here means the
existing browser save path followed by reopening/reloading the design.

The initial retry still encountered development-server memory restarts.
The failed OneDrive build cache was preserved outside the Git worktree.
For this bounded verification only, webpack ran with a 4096 MB heap and
`__NEXT_DISABLE_MEMORY_WATCHER=1` to avoid mid-test automatic reloads. This is
not a permanent fix or a recommended production setting. A Turbopack attempt
was rejected by its parser for the existing `::highlight` CSS selector;
no unrelated CSS or Next configuration was changed.

## Changed files

- `apps/web/src/lib/cadDirectBoxFeatures.ts`
- `apps/web/src/lib/directModeling.ts`
- `apps/web/src/lib/geometryOperationService.ts`
- `apps/web/src/lib/geometryWorker.ts`
- `apps/web/src/lib/geometryWorkerTypes.ts`
- `apps/web/src/workers/geometry.worker.ts`
- `apps/web/src/components/LayerlingEditor.tsx`
- `apps/web/src/components/WorkplaneViewport.tsx`
- `apps/web/src/components/workplane/DirectModelingManipulator.tsx`
- English, German, Czech and Dutch message catalogs
- `tests/e2e/cadDirectChamfer.e2e.ts`
- `tests/e2e/directModeling.e2e.ts`
- `tests/unit/directChamferManipulator.test.ts`
- This status and `DIRECT_MODELING_FEATURE_ANALYSIS.md`

## Not implemented or not verified

- General reliable topology-aware recognition of chamfers, fillets, holes,
  countersinks and pockets.
- General editor-accessible history-free editing beyond the narrow STEP
  chamfer, fillet, through-hole and pocket cases above.
- Generic B-Rep edge movement/rotation and face reconstruction.
- An automated browser regression suite and browser checks for the other
  requested operations and external/server save paths.
- Complete preservation checks for unaffected geometry.

The requested feature-editing phases must not be reported as complete.
Topology and selection risks remain for combinations outside the restricted
and tested cases.
