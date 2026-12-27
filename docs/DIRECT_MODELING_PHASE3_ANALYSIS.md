# Direct Modeling Phase 3: compatibility analysis

## Change status

- **Implemented:** Move Face on whole rotated STEP bodies.
- **Implemented:** Move Face on stored `cadBrep` bodies.
- **Implemented:** repeated Move Face previews and commits for current stored B-Reps.
- **Implemented:** repeated face rotation on stored/imported B-Reps through OCCT `draft`.
- **Implemented:** face extension through OCCT `stretchFace`.
- **Implemented:** direct Chamfer/Fillet actions reuse the existing edge modifier kernel workflow.
- **Implemented:** safe refusal of repeated face rotation on changed `cadBrep` bodies.
- **Implemented:** local-to-world position conversion for rotated STEP/B-Rep Move Face results.
- **Tested:** 100 x 60 x 40 mm box, x/y/z faces, +/-45 degree rotations, STEP round trips.
- **Tested:** whole rotated STEP Move Face and repeated Move Face on stored B-Rep.
- **Restricted:** edge-treated, mirrored, grouped, scaled or parametric bodies.
- **Not implemented:** stable OCCT face/edge identity records across arbitrary topology changes.

## Changed implementation

The Phase 3 implementation updates `moveImportedPlanarFace` so it can load either:

- an imported STEP body from `importedMesh.brepStep`; or
- a stored box B-Rep from `shape.cadBrep`.

It resolves the current planar face geometrically through local UV coordinates and normal matching, runs `offsetFaces`, normalizes the result, tessellates it for rendering, and stores:

- `brepStep` for imported STEP-backed shapes; or
- `cadBrep` and `cadBrepFrame` for stored box B-Reps.

`rotateLocalShiftToWorld` converts normalized OCCT local offsets back to World coordinates using the shape Euler rotation. This keeps the selected face operation on the local body frame without changing the shape's placement rotation.

`previewDirectFaceMove` now recognizes `source.cadBrep` and routes repeated Move Face previews through the same off-thread geometry task. The existing `DirectModelingManipulator` operation switch and Apply/Cancel flow remain unchanged.

## Existing operations

The implementation currently has the following paths:

- Move Face for unscaled STEP-backed six-face solids;
- Move Face for a stored `cadBrep` box after an accepted Direct Modeling operation;
- Analytic face rotation for axis-aligned, unmodified box primitives and unscaled STEP-backed simple boxes;
- Existing classic Chamfer and Fillet tools, reused from `EdgeModifierPanel`;
- Existing STEP import/export and `.lyl` history/save paths.

## Compatibility matrix

| Source operation | Move Face | Rotate Face | Chamfer/Fillet | STEP export/import |
|---|---|---|---|---|
| Original axis-aligned box | Implemented and tested | Implemented and tested | Implemented in the classic edge path | Tested |
| Move Face -> Move Face | Implemented for `cadBrep` boxes | Implemented through OCCT draft for supported planar faces | Classic edge tools remain available | Tested |
| Move Face -> Rotate Face | Implemented for stored B-Reps | Implemented through OCCT draft | Can reuse existing edge tools for supported solids | Tested |
| Rotate Face -> Move Face | Implemented for stored `cadBrep` | Implemented through OCCT draft | Existing classic edge flow may work only if topology remains valid | Tested |
| Rotate Face -> Fillet/Chamfer | Restricted until kernel continuation is tested | Implemented for supported planar B-Reps | Existing edge tool is a separate classic kernel path | Import/export remains subject to bake support |
| Fillet/Chamfer -> Move Face | Rejected for edge-treated bodies | Rejected for edge-treated bodies | Implemented in the classic workflow | Existing behavior retained |
| Whole rotated STEP body -> Move Face | Implemented; local shift converted to world coordinates | Restricted | Restricted | B-Rep/STEP export uses the existing import path |
| Repeated Move Face -> Move Face | Implemented for stored `cadBrep` | Not implemented | Restricted | Not yet composed in a dedicated test |

## Stable topological references

Face references are currently carried as a shape ID, dominant axis, side and local point/normal. OCCT face/edge indices are not stored across operations. For every preview and commit, the service identifies the current face geometrically through local UV coordinates, projected point separation and normal matching.

This is sufficient for:

- one Move Face operation on a planar STEP face;
- repeated Move Face operations on a stored six-face `cadBrep`;
- world/rotation transforms applied to the shape placement.

This is not sufficient for guaranteed references after:

- chamfer or fillet topology creation;
- arbitrary B-Rep face subdivision;
- repeated analytic rotation;
- holes and non-planar bodies.

Those cases must be rejected rather than guessed.

## Move Face on rotated bodies

The move service accepts imported STEP bodies and stored box `cadBrep` bodies even when the shape has X/Y/Z placement rotation. OCCT operations run in the local normalized body frame. The result is transformed back to world placement using the shape Euler rotation.

Mirrors, groups, edge treatments, parametric sources and scaled imported bodies remain rejected.

## Repeated rotation

Repeated `Rotate Face` uses the current solid and geometrically re-identifies the selected planar face. It calls OCCT `draft` with a neutral plane through the selected face's edge axis. The result is validated as a single solid with positive volume before it replaces the stored B-Rep or STEP-backed mesh.

Unsupported or ambiguous face references are refused; the operation never reconstructs a changed body from original primitive dimensions.

## Files

- `apps/web/src/lib/geometryOperationService.ts`
- `apps/web/src/lib/geometryWorker.ts`
- `apps/web/src/workers/geometry.worker.ts`
- `apps/web/src/components/LayerlingEditor.tsx`
- `apps/web/src/components/workplane/DirectModelingManipulator.tsx`
- `tests/e2e/directModeling.e2e.ts`
- `docs/DIRECT_FACE_ROTATION_BREP.md`
- `docs/DIRECT_MODELING_PHASE3_ANALYSIS.md`

## Test coverage

The focused Direct Modeling E2E suite contains:

- analytical rotation for x/y/z faces at 0, +/-1, +/-5, +/-15 and +/-45 degrees;
- exact 6-face, 12-edge, 1-shell and positive-volume validation;
- original Move Face history, save/load and STEP round trip;
- STEP-backed Move Face with positive and negative distances;
- STEP-backed analytic rotation and STEP reimport;
- Move Face on a STEP body with a 30-degree placement rotation;
- repeated Move Face on a stored `cadBrep`;
- STEP face extension through OCCT `stretchFace`;
- repeated Move Face and repeated face rotation on changed `cadBrep`;
- direct reuse of the existing Chamfer/Fillet edge workflow.

The focused unit suite covers the existing Direct Modeling axis and Move Face behavior. The repository TypeScript typecheck passes.
