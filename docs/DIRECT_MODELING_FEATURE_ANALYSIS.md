# Feature-aware direct modeling: baseline analysis

This is a code and test baseline, not a claim that Phase 4 is implemented.
The working tree was inspected at commit `36e62d1` on 2026-12-28.
The older Phase 3 analysis contains broader claims and should not be read as
evidence that the scenarios below have been verified.

Subsequent chamfer and selection changes, restricted STEP rotation fixes,
and their test limits are described in `DIRECT_MODELING_FEATURE_STATUS.md`.
The observations below describe the baseline, not the current implementation.

## Existing representation and selection

- `WorkplaneShape` can retain a serialized `cadBrep` or imported STEP text
  in `importedMesh.brepStep`. STEP import retains the original B-Rep and
  tessellation is used for display.
- Direct face selection records the shape ID, an axis and side, a local
  point and normal, and a world normal. It is not a persistent OCCT
  topological name. The viewport obtains its pick from display geometry;
  the operation service maps it back to a B-Rep face.
- The direct manipulator exposes move, rotate and extend for a selected
  face. Its chamfer and fillet buttons open the existing edge modifier;
  they do not recognize or edit a selected chamfer or fillet face.
- The existing CAD face list reports OCCT surface type, area, center,
  approximate width, neighbours and bends. This is geometric information,
  not a classifier of chamfers, fillets, holes, countersinks or pockets.
  OCCT bindings also expose surface and curve types and analytic surface
  data. They do not by themselves determine feature intent.
- Edge treatment history stores a pre-treatment snapshot, treatment
  parameters and edge references. Existing edit/replay workflows can
  reconstruct some recorded chamfers and fillets, subject to their own
  restrictions. This is not history-free STEP feature recognition; newer
  treatments may be skipped and reported by the existing workflow.

## Capability matrix

| Capability | Baseline | Limitations |
|---|---|---|
| Planar face move | Implemented for simple boxes and certain STEP/stored B-Rep service calls | Modified, scaled, grouped, mirrored and other cases are restricted; editor routing must be assessed separately from service tests. |
| Planar face rotation | Implemented for boxes and certain STEP/stored B-Reps | The STEP rotation regression below fails; direction, axis and repeated operations need stronger tests. |
| Planar face extension | OCCT `stretchFace` path exists | Limited to supported STEP/stored B-Reps; preservation of surrounding features has not been established. |
| Chamfer and fillet creation | Existing edge modifier uses OCCT | Creation from selected edges is not editing a selected existing feature face. |
| Chamfer and fillet modification | Existing history-based reconstruction is available in supported cases | Requires recorded treatment history; not a general imported-feature editor. |
| Hole and pocket modification | No history-free direct feature editor identified | Analytic cylinders alone cannot distinguish holes from bosses or fillets. |
| Direct edge modification | Existing edge tools select edges for treatments | Generic move, rotate, extend and shorten of a B-Rep edge with face reconstruction are not implemented. |
| Feature selection and classification | Surface kinds and adjacency are available to existing CAD tools | No verified, ambiguity-safe classifier or context-sensitive Phase 4 manipulator. |
| STEP | STEP source can be retained, and existing operations can import/export B-Reps | Editing imported chamfers, fillets, holes or pockets without history is not verified. |
| Undo/redo and `.lyl` | Existing editor history and serialization are used by direct previews/commits | Existing box tests are not proof for future feature operations. |

## Safety and integration findings

`validateSingleSolid` verifies one solid, OCCT validity and finite positive
volume. These checks do not prove that the requested face, axis, distance
or surrounding geometry is correct. The current rotation/extension face
resolver falls back from point-and-normal matching to normal-only, then
dominant-axis matching; uniqueness of a fallback is not proof of identity.
This needs an ambiguity-safe design and regression coverage before it can
be relied on for feature reconstruction.

The editor's Move Face preview currently tests `source.cadBrep` inside the
`source.importedMesh?.brepStep` branch. A stored B-Rep box without STEP
data therefore reaches the primitive move path instead of that nested
worker path. A service-level test is not evidence that the editor supports
the same sequence.

The analytic rotation branch and the STEP `draft` branch are distinct.
Neither shape validity nor positive volume alone proves the correct signed
rotation about the intended axis. Current validation also does not
independently prove preservation of every unaffected surface.

## Reproducible baseline

On Windows with Node.js `v24.11.1`:

- `npm run typecheck`: passed.
- `npm run test -- tests/unit/directModeling.test.ts`: 5 tests passed.
- `npm run test:e2e -- tests/e2e/directModeling.e2e.ts`: the existing
  STEP rotation assertion failed. It expects volume greater than
  `240000 mm³` for `+5°`, but OCCT returned approximately
  `235800.544 mm³`. The rest of the test run passed. This result alone
  does not establish whether the defect is in the sign convention,
  axis selection, implementation, or the test's expectation.
- A diagnostic of this specific `+X`, `+5°` STEP case showed the lower
  selected-face vertices remaining at local `x = 50 mm`, while the upper
  selected-face vertices moved from `x = 50` to `x = 46.50045 mm`. The
  primitive rotation path instead moves its upper `+X` edge outwards for
  a positive angle. Correcting only this one sign without checking the
  other faces and the intended axes would not establish a general fix.

## Prerequisites for feature editing

Before introducing a feature edit, establish a documented selection and
rotation convention and test actual angle, axis and unchanged geometry.
For each supported analytic feature, require a unique topology-aware
recognition with explicit ambiguity refusal, perform reconstruction on a
temporary solid, and verify expected measurements and unaffected geometry
as well as B-Rep validity. Imported STEP must be tested separately from
history-based reconstruction. Do not equate a cylindrical surface with a
hole or fillet, or a sloping plane with a chamfer.

## M1.4 investigation, 2026-12-29

The current commit is still `36e62d1`; the working tree already contained
uncommitted direct-modeling, face-sketch and documentation changes before
M1.4 began. These changes are not part of that commit. In particular,
`cadDirectBoxFeatures.ts` now reconstructs and compares a *single* box
chamfer, fillet, through hole or rectangular blind pocket. Its box recovery
requires all other features to be absent, so it cannot safely be reused as
a multiple-feature classifier without changing its safety contract.

The current editor probes recognition by attempting resize operations through
`geometryWorker.ts` and `geometry.worker.ts`; the service maps a picked mesh
point and normal to a unique OCCT face and rejects unsupported source states.
The existing preview, history and STEP serialization apply to those prior
single-feature operations, not automatically to a new recognizer.

The M1.4 proof in `cadDirectFeatureRecognition.ts` is deliberately separate
from editing. It reuses `validateSingleSolid` and existing OCCT topology,
surface, adjacency and Boolean APIs. It accepts only an axis-aligned box with
contained, parallel X-, Y- or Z-axis through holes and flat-bottom blind holes
that open at a box end and have disjoint projections perpendicular to the
hole axis. Even opposite blind holes that are disjoint in 3D but overlap in
that projection are refused. Each cylindrical face must have two circular
boundaries with unique, distinct, perpendicular planar neighbors. The source
must have six box planes plus one bottom plane per blind hole. A reconstructed
box and cylinders must match the source in both Boolean directions within a
volume tolerance. This comparison checks the supported entire body, not
general feature intent.

Results contain session-local cylindrical face and boundary-edge handles,
axis, center, depth and radius; blind holes also identify their opening side
and bottom face. The center is the axis point at the lower axial face boundary;
top and bottom refer to the higher and lower global axis coordinates,
not the cylinder's possibly reversed axis direction. Failures have an explicit
reason. Handles are not persistent
names and must not cross kernel sessions or checkpoint release boundaries.
The existing through-only entry point continues to refuse blind holes.

This hole classifier is not general feature recognition. The separate
conservative single-feature extensions described below classify restricted
fillets, chamfers and pockets. No new edit capability is enabled. Extending
the classifier requires explicit ambiguity handling and separate proofs for
each topology. See
`DIRECT_MODELING_TEST_MATRIX.md` and `DIRECT_MODELING_MILESTONE_STATUS.md`
for current evidence and outstanding acceptance criteria.

### STEP import and project history follow-up

The regular `importedShapeFromStep` path rotates STEP's Z-up frame into
Layerling's Y-up frame before storing its B-Rep. A focused OCCT test uses
this real import path for a box with a through hole and a box with both a
through hole and a blind hole, stores both as project history entries, exports
and reimports `.lyl`, and retrieves both entries using `historyStateAt`.
Both restored STEP bodies remain valid and geometrically equal to their
pre-save counterparts in both Boolean directions.

Previously the recognizer refused both restored bodies because it supported
only Z-axis cylinders. It now also recognizes the tested Y-up bodies. The
test retrieves the later, earlier, then later history entry, recognizing the
appropriate one or two holes each time. This is not a test of the editor's
Undo/Redo buttons or browser persistence. Its session-local handles must
not be saved.

### Read-only editor integration

The selected STEP-backed body can now be inspected on request in direct mode.
`geometryOperationService.ts` accepts only unscaled, unchanged, unlocked STEP
mesh bodies, imports the B-Rep and invokes the recognizer. It returns
serializable feature descriptions or a refusal reason, and releases its
checkpoint; OCCT handles never cross the worker boundary. The existing geometry
worker dispatch and page fallback are reused. The inspection does not enable
editing or change the CAD model.

The manipulator aborts or discards inspection results when the selected shape,
tool state or preview changes and shows errors explicitly. Its result refers
to the committed body, not a preview. The export panel is placed above the
direct-modeling controls while open so that the controls do not block export.
Only the fixture and interaction described in the test matrix were checked in
a browser; this integration does not make the recognizer general-purpose.

### X-axis follow-up

The same topology and reconstruction checks now handle parallel X-axis holes.
The perpendicular containment and overlap tests use Y and Z for X-axis holes;
the temporary comparison cutters point along positive X. Opening names still
refer to the higher or lower global axial coordinate, regardless of the
cylinder's direction. Mixed axes, touching or overlapping projections,
side-breaking holes and non-box topology remain refused. The operation remains
read-only and does not change feature-edit capabilities.

### Single-feature box follow-up

`recognizeBoxFeatures` first attempts the existing multiple-hole recognition.
For a different topology it considers only a single equal-distance chamfer,
convex cylindrical fillet or rectangular blind pocket on a recoverable box.
Candidate selection uses surface types, normal relationships and, for pockets,
face adjacency and supporting planes. The existing single-feature edit
implementation was factored so that recognition and editing reuse its box
recovery and two-way Boolean reconstruction checks. An accepted candidate
must reconstruct the entire source, not merely match its volume. The tests
also exercise rotated STEP geometry and reversed face enumeration for selected
examples; this is not general rotated-hole support.

The kernel-local result identifies the principal feature face and its
boundary edges; a blind hole includes its bottom and a pocket its four walls.
The pocket's reported boundary edges are those of its floor, not every edge
of its walls. The service copies surface type, area and centroid, boundary
curve type and length, and the relevant dimensions into plain data before
releasing the kernel checkpoint. Hole axis and center are in the stored
STEP/B-Rep coordinates. These descriptions are not stable topological names,
and inspection results are neither saved nor used to unlock editing.

### Mixed-feature box follow-up

A box can additionally contain independent equal-distance chamfers, convex
fillets or rectangular blind pockets together with parallel, non-intersecting
through and flat-bottom blind holes. The classifier temporarily removes a
candidate and recursively recognizes the remainder, with a maximum recursion
depth of three. It maps recovered features back to uniquely matching original
faces and edges using surface/curve types, bounds, centroid, measurements,
cylinder parameters and adjacency; planar normals, line endpoints and complete
feature-face boundaries are checked where applicable. It reconstructs each
removed feature and compares the entire result against the source in both
Boolean directions. Edge treatments require exactly one matching base edge.
The pocket check also verifies its rectangular floor, depth and removed
volume. Only original source handles leave the checkpoint. Failed or ambiguous
matches are refused; kernel memory faults propagate.

The tested combinations include chamfer plus fillet with or without a through
hole, and pocket plus chamfer or fillet. For the former, face and edge
enumeration were explicitly reversed in a test. Project API roundtrips and
restored history inspection were tested for chamfer/fillet and chamfer/pocket.
Exactly two independent rectangular blind pockets are also recognized after
STEP import despite differing construction order and reversed face
enumeration. The complete source is reconstructed recursively and checked in
both Boolean directions. This read-only recognition does not enable editing
either pocket. These examples do not establish support for every combination
or provide a general proof of geometric correspondence for all curve types.
Additional same-kind edge-treatment combinations, three or more pockets,
interacting features, general planar/cylindrical bodies and arbitrary axes
for multiple holes remain unsupported or unverified. The service also
refuses application-level rotations, scaling and other unsupported shape state
even where the stored STEP geometry itself can be recognized in a rotated frame.

### Pocket vertex-list robustness

The pocket candidate and reconstruction checks compute projected extrema
incrementally instead of passing an unbounded vertex array to `Math.min` or
`Math.max`. Non-finite projections still cause refusal. A regression test
uses a real two-pocket OCCT solid, repeats its existing vertex handles and
imposes an artificial 1,000-argument limit on these functions. The test
failed with a `RangeError` before the change and passed afterward; it also
checks solid validity and source equality in both Boolean directions. This is
an argument-limit stress test, not evidence that a complex STEP model with
many distinct vertices is recognized or edited.

### Two independent chamfers

The read-only recursive recognizer additionally considers an eight-face,
all-planar body with two geometrically distinct chamfer candidates. It orders
the candidates by their centers, removes one temporarily and applies the same
source-face mapping, unique-edge reconstruction, single-solid validation and
two-way Boolean comparisons used for existing mixed features. A tested
axis-aligned box with two disjoint chamfers was constructed in opposite orders,
exported/imported as STEP, and inspected with both normal and reversed face and
edge enumeration. The feature sizes, original handles, positive volume and
source equality were checked. Three chamfers and an intersecting pair were
refused without source mutation in the tested cases. A separate pair whose
candidate normals are parallel was also refused unchanged.

The service also inspected both restored states of a STEP-backed `.lyl`
project history in the sequence 1, 0, 1, with two-way geometry comparisons.
This is not a browser Undo/Redo or native save test, and it does not enable
editing these chamfers: a service-level test selects each chamfer from the
rendered mesh and verifies resize refusal without modifying the input shape.
Other geometries and further
combinations remain unsupported or unverified.

An interactive scripted browser session imported a generated two-chamfer STEP
box into a local production build, selected a planar face and inspected both
widths (2 and 3 mm). After browser reload and after Undo/Redo of the import,
fresh inspections again showed both widths. A switch to Classic retained the
displayed 40 × 30 × 20 mm dimensions. This session is not a checked-in browser
regression, an Undo/Redo test of feature editing, a native save test, or a
browser-side Boolean comparison.

### Worker initialization follow-up

The geometry worker again attempts its existing Manifold initialization
before direct-modeling tasks rather than exempting them. A focused worker
regression and all 87 OCCT direct-modeling tests passed after the change.
Initialization failure still follows the worker's existing error policy;
first-use latency was not measured.
