# Direct face rotation

## Reproduction

The 100 x 60 x 40 mm box produced an oversized valid or invalid result when the OCCT `draft` operation was used with an arbitrary neutral plane and pull direction. The previously observed result was not caused by a missing degree/radian conversion: in this Direct Modeling workflow it treated a draft face under the wrong geometric model.

## Root cause

`draft`/`BRepOffsetAPI_DraftAngle` is a demolding/draft operation around a neutral plane. It does not define an isolated face rotation around an edge as a bounded 8-vertex box transformation. The neutral plane, pull direction and face side change the modeled surfaces; without exact box constraints, OCCT can produce a much larger solid.

## Implementation

The implemented operation is intentionally limited to:

- axis-aligned, unmodified box primitives;
- STEP-backed solids with exactly one valid solid and exactly six planar faces;
- angles from -45 degrees through +45 degrees;
- an offered edge axis derived from the selected face:
  - X face: Z axis;
  - Y face: X axis;
  - Z face: Y axis.

The selected face is rotated around the in-plane edge at the lower edge of the corresponding axis. The resulting 8-vertex hexahedron is rebuilt from six four-edge wires and analytical planar faces with `makeLineEdge`, `makeWire`, `makeFace`, and `buildSolidFromFaces`. The result is validated as exactly one valid solid with positive volume and exactly six planar faces, twelve edges, and one closed shell.

Implementation locations:

- `apps/web/src/lib/geometryOperationService.ts`
- `apps/web/src/lib/geometryWorker.ts`
- `apps/web/src/workers/geometry.worker.ts`
- `apps/web/src/components/workplane/DirectModelingManipulator.tsx`
- `apps/web/src/components/LayerlingEditor.tsx`

## Tests

The E2E suite verifies 0, +1, -1, +5, -5, +15, -15, +45 and -45 degrees for exact box B-Reps, including six planar faces, twelve edges, one shell, valid solids and positive volume. It also verifies STEP-backed simple-box rotation, undo/redo infrastructure, move/redo, save/load and STEP export/round trips in the existing Direct Modeling acceptance suite.

## Known limitations

The operation is refused for:

- holes or edge treatments;
- groups and modified parametric bodies;
- rotated or mirrored bodies;
- non-planar STEP bodies;
- STEP bodies with more than six faces;
- angles outside the supported range.

The implementation does not use mesh deformation as a substitute for CAD geometry. Unsupported geometries remain unchanged.
