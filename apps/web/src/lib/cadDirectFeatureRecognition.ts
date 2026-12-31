import { OcctError, OcctErrorCode, type OcctKernel, type ShapeHandle } from "occt-wasm";
import {
  DIRECT_CHAMFER_REFUSAL, DIRECT_FILLET_REFUSAL, DIRECT_POCKET_REFUSAL,
  recognizeSingleBoxEdgeTreatment, recognizeSingleBoxPocket,
  type RecognizedBoxEdgeTreatment, type RecognizedBoxPocket,
} from "@/lib/cadDirectBoxFeatures";
import { deleteFacesSolid, DELETE_FACES_UNCHANGED_MESSAGE } from "@/lib/cadDeleteFaces";
import { validateSingleSolid } from "@/lib/geometryValidationService";

type Point3 = { x: number; y: number; z: number };
type HoleAxis = "x" | "y" | "z";
type Bounds = ReturnType<OcctKernel["getBoundingBox"]>;

function axisRange(bounds: Bounds, axis: HoleAxis): [number, number] {
  return axis === "x" ? [bounds.xmin, bounds.xmax] : axis === "y" ? [bounds.ymin, bounds.ymax] : [bounds.zmin, bounds.zmax];
}

type RecognizedHoleBase = {
  face: ShapeHandle;
  boundaryEdges: [ShapeHandle, ShapeHandle];
  radius: number;
  axis: Point3;
  // Point on the axis at the lower face boundary, not the midpoint.
  center: Point3;
  depth: number;
};

export type RecognizedThroughHole = RecognizedHoleBase & { kind: "through-hole" };
export type RecognizedBlindHole = RecognizedHoleBase & {
  kind: "blind-hole";
  // "top" and "bottom" denote the higher and lower coordinate along the global axis.
  opening: "top" | "bottom";
  bottomFace: ShapeHandle;
};
export type RecognizedBoxHole = RecognizedThroughHole | RecognizedBlindHole;

export type BoxHoleRecognition =
  | { ok: true; holes: RecognizedThroughHole[] }
  | { ok: false; reason: string };

export type BoxHolesRecognition =
  | { ok: true; holes: RecognizedBoxHole[] }
  | { ok: false; reason: string };

export type RecognizedBoxFeature = RecognizedBoxHole | RecognizedBoxEdgeTreatment | RecognizedBoxPocket;
export type BoxFeaturesRecognition =
  | { ok: true; features: RecognizedBoxFeature[] }
  | { ok: false; reason: string };

/**
 * Recognize parallel X-, Y- or Z-axis holes with disjoint perpendicular projections in an
 * axis-aligned box. Returned handles belong to the caller's kernel session.
 * The reference reconstruction is temporary and never modifies the source.
 */
export function recognizeBoxHoles(cad: OcctKernel, body: ShapeHandle): BoxHolesRecognition {
  const source = validateSingleSolid(cad, body);
  if (!source.ok) return source;
  const faces = cad.getSubShapes(source.solid, "face");
  const planar = faces.filter((face) => cad.surfaceType(face) === "plane");
  const cylinders = faces.filter((face) => cad.surfaceType(face) === "cylinder");
  if (planar.length < 6 || cylinders.length === 0 || planar.length + cylinders.length !== faces.length) {
    return { ok: false, reason: "Expected a box with planar and cylindrical faces." };
  }
  const bounds = cad.getBoundingBox(source.solid, false);
  const width = bounds.xmax - bounds.xmin;
  const depth = bounds.ymax - bounds.ymin;
  const height = bounds.zmax - bounds.zmin;
  if (![bounds.xmin, bounds.ymin, bounds.zmin, width, depth, height].every(Number.isFinite)
    || Math.min(width, depth, height) <= 1e-6) {
    return { ok: false, reason: "The body has invalid or degenerate bounds." };
  }
  const tolerance = Math.max(1e-6, Math.max(width, depth, height) * 1e-8);
  const holes: RecognizedBoxHole[] = [];
  let holeAxis: HoleAxis | undefined;
  for (const face of cylinders) {
    const surface = cad.surfaceData(face);
    if (surface.kind !== "cylinder" || !Number.isFinite(surface.radius) || surface.radius <= tolerance
      || ![surface.location.x, surface.location.y, surface.location.z, surface.axis.x, surface.axis.y, surface.axis.z].every(Number.isFinite)) {
      return { ok: false, reason: "Invalid cylindrical surface." };
    }
    const norm = Math.hypot(surface.axis.x, surface.axis.y, surface.axis.z);
    if (!Number.isFinite(norm) || norm < 1e-8) return { ok: false, reason: "Invalid cylindrical axis." };
    const axis: HoleAxis | null = Math.hypot(surface.axis.y, surface.axis.z) / norm <= 1e-8 ? "x"
      : Math.hypot(surface.axis.x, surface.axis.z) / norm <= 1e-8 ? "y"
      : Math.hypot(surface.axis.x, surface.axis.y) / norm <= 1e-8 ? "z" : null;
    if (!axis) return { ok: false, reason: "Only axis-aligned cylinders are supported." };
    if (holeAxis && holeAxis !== axis) return { ok: false, reason: "Cylinders must have parallel axes." };
    holeAxis = axis;
    const uv = cad.uvBounds(face);
    const faceBounds = cad.getBoundingBox(face, false);
    const [minimum, maximum] = axisRange(bounds, axis);
    const [faceMinimum, faceMaximum] = axisRange(faceBounds, axis);
    if (![uv.uMin, uv.uMax, faceMinimum, faceMaximum].every(Number.isFinite)
      || Math.abs(uv.uMax - uv.uMin - 2 * Math.PI) > 1e-6) {
      return { ok: false, reason: "The cylinder is not a complete cylindrical face." };
    }
    const atBottom = Math.abs(faceMinimum - minimum) <= tolerance;
    const atTop = Math.abs(faceMaximum - maximum) <= tolerance;
    const holeDepth = faceMaximum - faceMinimum;
    if ((!atBottom && !atTop) || faceMinimum < minimum - tolerance
      || faceMaximum > maximum + tolerance || holeDepth <= tolerance) {
      return { ok: false, reason: "The cylindrical face does not reach a box end." };
    }
    const perpendicular: [HoleAxis, HoleAxis] = axis === "x" ? ["y", "z"] : axis === "y" ? ["x", "z"] : ["x", "y"];
    const radius = surface.radius;
    if (perpendicular.some((direction) => {
      const [minimum, maximum] = axisRange(bounds, direction);
      return surface.location[direction] - radius <= minimum + tolerance
        || surface.location[direction] + radius >= maximum - tolerance;
    })) {
      return { ok: false, reason: "The cylinder is not contained within the box sides." };
    }
    const circles = cad.getSubShapes(face, "edge").filter((edge) => cad.curveType(edge) === "circle");
    if (circles.length !== 2) {
      return { ok: false, reason: "The hole must have two circular boundaries." };
    }
    const neighbors = circles.map((edge) => planar.filter((candidate) =>
      cad.getSubShapes(candidate, "edge").some((other) => cad.isSame(edge, other))));
    if (neighbors.some((adjacent) => adjacent.length !== 1)
      || cad.isSame(neighbors[0][0], neighbors[1][0])) {
      return { ok: false, reason: "The hole boundaries do not have unique planar neighbors." };
    }
    for (const [index, adjacent] of neighbors.entries()) {
      const [edgeMinimum, edgeMaximum] = axisRange(cad.getBoundingBox(circles[index], false), axis);
      if (![edgeMinimum, edgeMaximum].every(Number.isFinite)
        || Math.abs(edgeMaximum - edgeMinimum) > tolerance) {
        return { ok: false, reason: "The hole boundary is not in a perpendicular plane." };
      }
      const [neighborMinimum, neighborMaximum] = axisRange(cad.getBoundingBox(adjacent[0], false), axis);
      if (![neighborMinimum, neighborMaximum].every(Number.isFinite)
        || Math.abs(neighborMaximum - neighborMinimum) > tolerance
        || Math.abs(neighborMinimum - edgeMinimum) > tolerance) {
        return { ok: false, reason: "The hole boundary does not meet a perpendicular plane." };
      }
    }
    if (holes.some((hole) => Math.hypot(...perpendicular.map((direction) =>
      hole.center[direction] - surface.location[direction])) <= hole.radius + radius + tolerance)) {
      return { ok: false, reason: "The cylindrical features overlap or touch in perpendicular projection." };
    }
    const direction: Point3 = { x: 0, y: 0, z: 0 };
    direction[axis] = surface.axis[axis] / norm;
    const base: RecognizedHoleBase = {
      face,
      boundaryEdges: [circles[0], circles[1]],
      radius,
      axis: direction,
      center: { ...surface.location, [axis]: faceMinimum },
      depth: holeDepth,
    };
    if (atBottom && atTop) {
      holes.push({ ...base, kind: "through-hole" });
    } else {
      const bottomPosition = atTop ? faceMinimum : faceMaximum;
      const bottomNeighbors = circles.flatMap((edge, index) => {
        const [edgeMinimum] = axisRange(cad.getBoundingBox(edge, false), axis);
        return Math.abs(edgeMinimum - bottomPosition) <= tolerance ? neighbors[index] : [];
      });
      if (bottomNeighbors.length !== 1) return { ok: false, reason: "The blind hole bottom is ambiguous." };
      holes.push({ ...base, kind: "blind-hole", opening: atTop ? "top" : "bottom", bottomFace: bottomNeighbors[0] });
    }
  }

  if (planar.length !== 6 + holes.filter((hole) => hole.kind === "blind-hole").length) {
    return { ok: false, reason: "Unexpected planar topology for a box with holes." };
  }
  const mark = cad.checkpoint();
  try {
    let reference = cad.translate(cad.makeBox(width, depth, height), bounds.xmin, bounds.ymin, bounds.zmin);
    const margin = Math.max(1, (holeAxis === "x" ? width : holeAxis === "y" ? depth : height) * 0.01);
    for (const hole of holes) {
      const extendBottom = hole.kind === "through-hole" || hole.opening === "bottom" ? margin : 0;
      const extendTop = hole.kind === "through-hole" || hole.opening === "top" ? margin : 0;
      const cylinder = cad.makeCylinder(hole.radius, hole.depth + extendBottom + extendTop);
      const oriented = holeAxis === "x" ? cad.rotate(cylinder, {
        point: { x: 0, y: 0, z: 0 }, direction: { x: 0, y: 1, z: 0 },
      }, Math.PI / 2) : holeAxis === "y" ? cad.rotate(cylinder, {
        point: { x: 0, y: 0, z: 0 }, direction: { x: 1, y: 0, z: 0 },
      }, -Math.PI / 2) : cylinder;
      const cutter = cad.translate(oriented,
        hole.center.x - (holeAxis === "x" ? extendBottom : 0),
        hole.center.y - (holeAxis === "y" ? extendBottom : 0),
        hole.center.z - (holeAxis === "z" ? extendBottom : 0));
      reference = cad.cut(reference, cutter);
    }
    const validReference = validateSingleSolid(cad, reference);
    const volumeTolerance = Math.max(1e-7, source.volume * 1e-8);
    if (!validReference.ok) return { ok: false, reason: "The reconstructed reference is not a valid single solid." };
    const missing = cad.getVolume(cad.cut(source.solid, validReference.solid));
    const extra = cad.getVolume(cad.cut(validReference.solid, source.solid));
    if (![missing, extra].every(Number.isFinite)
      || Math.abs(missing) > volumeTolerance || Math.abs(extra) > volumeTolerance) {
      return { ok: false, reason: "The reconstructed box and holes do not uniquely match the source." };
    }
  } finally {
    cad.releaseSince(mark);
  }
  return { ok: true, holes };
}

export function recognizeBoxThroughHoles(cad: OcctKernel, body: ShapeHandle): BoxHoleRecognition {
  const result = recognizeBoxHoles(cad, body);
  if (!result.ok) return result;
  const holes: RecognizedThroughHole[] = [];
  for (const hole of result.holes) {
    if (hole.kind !== "through-hole") return { ok: false, reason: "Blind holes are not through holes." };
    holes.push(hole);
  }
  return { ok: true, holes };
}

function planarNormals(cad: OcctKernel, planes: ShapeHandle[]): Array<Point3 | null> {
  return planes.map((face) => {
    const uv = cad.uvBounds(face);
    const normal = cad.surfaceNormal(face, (uv.uMin + uv.uMax) / 2, (uv.vMin + uv.vMax) / 2);
    const length = Math.hypot(normal.x, normal.y, normal.z);
    return Number.isFinite(length) && length > 1e-8
      ? { x: normal.x / length, y: normal.y / length, z: normal.z / length }
      : null;
  });
}

function boxPocketCandidates(cad: OcctKernel, solid: ShapeHandle, planes: ShapeHandle[], normals: Array<Point3 | null>): ShapeHandle[] {
  const vertices = cad.getSubShapes(solid, "vertex").map((vertex) => cad.vertexPosition(vertex));
  const bounds = cad.getBoundingBox(solid, false);
  const tolerance = Math.max(1e-6, Math.max(bounds.xmax - bounds.xmin, bounds.ymax - bounds.ymin, bounds.zmax - bounds.zmin) * 1e-8);
  const supporting = planes.map((face, index) => {
    const normal = normals[index];
    if (!normal || vertices.length === 0) return true;
    const uv = cad.uvBounds(face);
    const point = cad.pointOnSurface(face, (uv.uMin + uv.uMax) / 2, (uv.vMin + uv.vMax) / 2);
    const project = (p: Point3) => p.x * normal.x + p.y * normal.y + p.z * normal.z;
    const position = project(point);
    if (!Number.isFinite(position)) return true;
    let minimum = Infinity;
    let maximum = -Infinity;
    for (const vertex of vertices) {
      const value = project(vertex);
      if (!Number.isFinite(value)) return true;
      minimum = Math.min(minimum, value);
      maximum = Math.max(maximum, value);
    }
    return Math.abs(position - minimum) <= tolerance || Math.abs(position - maximum) <= tolerance;
  });
  return planes.filter((face, index) => {
    if (supporting[index]) return false;
    const edges = cad.getSubShapes(face, "edge");
    if (edges.length !== 4 || edges.some((edge) => cad.curveType(edge) !== "line")) return false;
    return edges.every((edge) => {
      const adjacent = planes.map((other, otherIndex) => ({ other, otherIndex })).filter(({ other, otherIndex }) =>
        otherIndex !== index && cad.getSubShapes(other, "edge").some((candidate) => cad.isSame(candidate, edge)));
      return adjacent.length === 1 && !supporting[adjacent[0].otherIndex];
    });
  });
}

function recognizeBoxFeatureWithOthers(
  cad: OcctKernel,
  source: { solid: ShapeHandle; volume: number },
  faces: ShapeHandle[],
  planes: ShapeHandle[],
  cylinders: ShapeHandle[],
  kind: "chamfer" | "fillet" | "pocket",
  depth: number,
): BoxFeaturesRecognition {
  const refusal = `The ${kind} and other features are not independently and uniquely reconstructible.`;
  const refuse = (detail: string): BoxFeaturesRecognition => ({ ok: false, reason: `${refusal} ${detail}` });
  let candidates: ShapeHandle[];
  if (kind === "chamfer") {
    const normals = planarNormals(cad, planes);
    if (normals.some((normal) => normal === null)) return refuse("A planar face has an invalid normal.");
    candidates = planes.filter((_, index) => {
      const normal = normals[index];
      return normal !== null && normals.every((other, otherIndex) => otherIndex === index
        || (other !== null && Math.abs(normal.x * other.x + normal.y * other.y + normal.z * other.z) < 1 - 1e-7));
    });
  } else if (kind === "fillet") {
    candidates = cylinders.filter((face) => {
      const uv = cad.uvBounds(face);
      return [uv.uMin, uv.uMax].every(Number.isFinite) && Math.abs(uv.uMax - uv.uMin - 2 * Math.PI) > 1e-6;
    });
  } else {
    candidates = boxPocketCandidates(cad, source.solid, planes, planarNormals(cad, planes));
  }
  if ((kind === "pocket" || (kind === "chamfer" && faces.length === 8 && planes.length === 8 && cylinders.length === 0))
    && candidates.length === 2) {
    const bounds = cad.getBoundingBox(source.solid, false);
    const tolerance = Math.max(1e-6, Math.max(bounds.xmax - bounds.xmin, bounds.ymax - bounds.ymin, bounds.zmax - bounds.zmin) * 1e-8);
    const centers = candidates.map((face) => cad.getSurfaceCenterOfMass(face));
    if (centers.some((center) => ![center.x, center.y, center.z].every(Number.isFinite))) {
      return refuse(`A ${kind} candidate has an invalid center.`);
    }
    const delta = (a: Point3, b: Point3) => [a.x - b.x, a.y - b.y, a.z - b.z]
      .find((value) => Math.abs(value) > tolerance);
    const order = delta(centers[0], centers[1]);
    if (order === undefined) return refuse(`The ${kind} candidates cannot be ordered uniquely.`);
    if (order > 0) candidates.reverse();
    candidates = [candidates[0]];
  }
  if (candidates.length !== 1) return refuse(`There is no unique ${kind} face candidate.`);
  const treatmentFace = candidates[0];
  const treatmentEdges = cad.getSubShapes(treatmentFace, "edge");
  const curves = treatmentEdges.map((edge) => cad.curveType(edge)).sort();
  const expectedCurves = kind === "fillet" ? ["circle", "circle", "line", "line"] : ["line", "line", "line", "line"];
  if (curves.length !== expectedCurves.length || curves.some((curve, index) => curve !== expectedCurves[index])) {
    return refuse(`The ${kind} candidate has unsupported boundary edges.`);
  }
  const cylinder = kind === "fillet" ? cad.getFaceCylinderData(treatmentFace) : null;
  if (kind === "fillet" && (!cylinder || !Number.isFinite(cylinder.radius) || cylinder.radius <= 0)) {
    return refuse("The fillet cylinder is invalid.");
  }
  const walls: ShapeHandle[] = [];
  if (kind === "pocket") {
    for (const edge of treatmentEdges) {
      const neighbors = planes.filter((face) => !cad.isSame(face, treatmentFace)
        && cad.getSubShapes(face, "edge").some((candidate) => cad.isSame(candidate, edge)));
      if (neighbors.length !== 1 || walls.some((wall) => cad.isSame(wall, neighbors[0]))) {
        return refuse("The pocket walls are ambiguous.");
      }
      walls.push(neighbors[0]);
    }
    const lengths = treatmentEdges.map((edge) => cad.curveLength(edge)).sort((a, b) => a - b);
    const area = cad.getSurfaceArea(treatmentFace);
    const tolerance = Math.max(1e-6, lengths[3] * 1e-8);
    if (lengths.some((value) => !Number.isFinite(value) || value <= 0) || !Number.isFinite(area)
      || Math.abs(lengths[0] - lengths[1]) > tolerance || Math.abs(lengths[2] - lengths[3]) > tolerance
      || Math.abs(area - lengths[0] * lengths[3]) > Math.max(1e-7, area * 1e-8)) {
      return refuse("The pocket floor is not rectangular.");
    }
  }
  const originalEdges = cad.getSubShapes(source.solid, "edge");
  const bounds = cad.getBoundingBox(source.solid, false);
  const distanceTolerance = Math.max(1e-6, Math.max(bounds.xmax - bounds.xmin, bounds.ymax - bounds.ymin, bounds.zmax - bounds.zmin) * 1e-8);
  const sameGeometry = (a: ShapeHandle, b: ShapeHandle, type: "face" | "edge") => {
    if (type === "face" ? cad.surfaceType(a) !== cad.surfaceType(b) : cad.curveType(a) !== cad.curveType(b)) return false;
    if (type === "face" && cad.surfaceType(a) === "plane") {
      const normals = planarNormals(cad, [a, b]);
      if (!normals[0] || !normals[1]
        || Math.abs(normals[0].x * normals[1].x + normals[0].y * normals[1].y + normals[0].z * normals[1].z) < 1 - 1e-8) return false;
    }
    if (type === "face" && cad.surfaceType(a) === "cylinder") {
      const first = cad.surfaceData(a);
      const second = cad.surfaceData(b);
      if (first.kind !== "cylinder" || second.kind !== "cylinder"
        || ![first.radius, second.radius, first.axis.x, first.axis.y, first.axis.z,
          second.axis.x, second.axis.y, second.axis.z].every(Number.isFinite)
        || Math.abs(first.radius - second.radius) > distanceTolerance) return false;
      const firstLength = Math.hypot(first.axis.x, first.axis.y, first.axis.z);
      const secondLength = Math.hypot(second.axis.x, second.axis.y, second.axis.z);
      if (firstLength < 1e-8 || secondLength < 1e-8
        || Math.abs(first.axis.x * second.axis.x + first.axis.y * second.axis.y + first.axis.z * second.axis.z)
          / (firstLength * secondLength) < 1 - 1e-8) return false;
    }
    if (type === "edge" && cad.curveType(a) === "line") {
      const first = cad.getSubShapes(a, "vertex").map((vertex) => cad.vertexPosition(vertex));
      const second = cad.getSubShapes(b, "vertex").map((vertex) => cad.vertexPosition(vertex));
      const near = (x: Point3, y: Point3) => Math.hypot(x.x - y.x, x.y - y.y, x.z - y.z) <= distanceTolerance;
      if (first.length !== 2 || second.length !== 2
        || (!(near(first[0], second[0]) && near(first[1], second[1]))
          && !(near(first[0], second[1]) && near(first[1], second[0])))) return false;
    }
    const boxA = cad.getBoundingBox(a, false);
    const boxB = cad.getBoundingBox(b, false);
    const valuesA = [boxA.xmin, boxA.ymin, boxA.zmin, boxA.xmax, boxA.ymax, boxA.zmax];
    const valuesB = [boxB.xmin, boxB.ymin, boxB.zmin, boxB.xmax, boxB.ymax, boxB.zmax];
    if (![...valuesA, ...valuesB].every(Number.isFinite)
      || valuesA.some((value, index) => Math.abs(value - valuesB[index]) > distanceTolerance)) return false;
    const centerA = type === "face" ? cad.getSurfaceCenterOfMass(a) : cad.getLinearCenterOfMass(a);
    const centerB = type === "face" ? cad.getSurfaceCenterOfMass(b) : cad.getLinearCenterOfMass(b);
    const measureA = type === "face" ? cad.getSurfaceArea(a) : cad.curveLength(a);
    const measureB = type === "face" ? cad.getSurfaceArea(b) : cad.curveLength(b);
    return [centerA.x, centerA.y, centerA.z, centerB.x, centerB.y, centerB.z, measureA, measureB].every(Number.isFinite)
      && Math.hypot(centerA.x - centerB.x, centerA.y - centerB.y, centerA.z - centerB.z) <= distanceTolerance
      && Math.abs(measureA - measureB) <= Math.max(1e-7, Math.abs(measureA) * 1e-8);
  };
  const uniqueMatch = (handle: ShapeHandle, candidates: ShapeHandle[], type: "face" | "edge") => {
    const matches = candidates.filter((candidate) => sameGeometry(handle, candidate, type));
    return matches.length === 1 ? matches[0] : undefined;
  };
  const mark = cad.checkpoint();
  try {
    let recovered: ShapeHandle;
    try {
      recovered = deleteFacesSolid(cad, source.solid, [treatmentFace, ...walls]);
    } catch (error) {
      if (error instanceof Error && error.message === DELETE_FACES_UNCHANGED_MESSAGE) return refuse(`The ${kind} could not be removed safely.`);
      throw error;
    }
    const validBase = validateSingleSolid(cad, recovered);
    if (!validBase.ok) return refuse("The recovered body is not a valid single solid.");
    const recognition = recognizeBoxFeaturesInternal(cad, validBase.solid, depth + 1);
    if (!recognition.ok) return refuse(`The recovered features were refused: ${recognition.reason}`);
    const features: RecognizedBoxFeature[] = [];
    for (const feature of recognition.features) {
      const face = uniqueMatch(feature.face, faces, "face");
      const edges = feature.boundaryEdges.map((edge) => uniqueMatch(edge, originalEdges, "edge"));
      if (!face || edges.some((edge) => edge === undefined)) return refuse(`A feature face or boundary changed when the ${kind} was removed.`);
      const sourceBoundary = cad.getSubShapes(face, "edge");
      if (!edges.every((edge) => edge !== undefined && sourceBoundary.some((candidate) => cad.isSame(candidate, edge)))) {
        return refuse("A recovered boundary does not belong to its source face.");
      }
      const mappedEdges = edges.filter((edge): edge is ShapeHandle => edge !== undefined);
      if (feature.kind === "through-hole" || feature.kind === "blind-hole") {
        const uv = cad.uvBounds(face);
        if (mappedEdges.length !== 2 || ![uv.uMin, uv.uMax].every(Number.isFinite)
          || Math.abs(uv.uMax - uv.uMin - 2 * Math.PI) > 1e-6
          || sourceBoundary.filter((edge) => cad.curveType(edge) === "circle").length !== 2) {
          return refuse("The recovered hole is not a complete cylindrical face.");
        }
        if (feature.kind === "through-hole") {
          features.push({ ...feature, face, boundaryEdges: [mappedEdges[0], mappedEdges[1]] });
          continue;
        }
        const bottomFace = uniqueMatch(feature.bottomFace, faces, "face");
        if (!bottomFace) return refuse(`A blind-hole bottom changed when the ${kind} was removed.`);
        const bottomEdges = cad.getSubShapes(bottomFace, "edge");
        if (!mappedEdges.some((edge) => bottomEdges.some((candidate) => cad.isSame(candidate, edge)))) {
          return refuse("The blind-hole bottom is not adjacent to its cylinder.");
        }
        features.push({ ...feature, face, bottomFace, boundaryEdges: [mappedEdges[0], mappedEdges[1]] });
      } else if (feature.kind === "pocket") {
        if (sourceBoundary.length !== mappedEdges.length) return refuse("The recovered pocket floor has additional boundaries.");
        const mappedWalls = feature.wallFaces.map((wall) => uniqueMatch(wall, faces, "face"));
        if (mappedWalls.some((wall) => wall === undefined)) return refuse("A recovered pocket wall changed.");
        const wallFaces = mappedWalls.filter((wall): wall is ShapeHandle => wall !== undefined);
        if (!mappedEdges.every((edge) => wallFaces.some((wall) =>
          cad.getSubShapes(wall, "edge").some((candidate) => cad.isSame(candidate, edge))))) {
          return refuse("A recovered pocket wall is not adjacent to its floor.");
        }
        features.push({ ...feature, face, wallFaces, boundaryEdges: mappedEdges });
      } else {
        if (sourceBoundary.length !== mappedEdges.length) return refuse("The recovered edge treatment has additional boundaries.");
        features.push({ ...feature, face, boundaryEdges: mappedEdges });
      }
    }
    const removed = validBase.volume - source.volume;
    const tolerance = Math.max(1e-7, validBase.volume * 1e-8);
    if (!Number.isFinite(removed) || removed <= tolerance) return refuse(`The recovered ${kind} volume is invalid.`);
    if (kind === "pocket") {
      const uv = cad.uvBounds(treatmentFace);
      const u = (uv.uMin + uv.uMax) / 2;
      const v = (uv.vMin + uv.vMax) / 2;
      const normal = cad.surfaceNormal(treatmentFace, u, v);
      const norm = Math.hypot(normal.x, normal.y, normal.z);
      if (!Number.isFinite(norm) || norm < 1e-8) return refuse("The pocket floor normal is invalid.");
      const direction = { x: normal.x / norm, y: normal.y / norm, z: normal.z / norm };
      const projection = (point: Point3) => point.x * direction.x + point.y * direction.y + point.z * direction.z;
      const vertices = cad.getSubShapes(validBase.solid, "vertex").map((vertex) => projection(cad.vertexPosition(vertex)));
      const floor = projection(cad.pointOnSurface(treatmentFace, u, v));
      if (vertices.length === 0 || !Number.isFinite(floor) || !vertices.every(Number.isFinite)) return refuse("The pocket bounds are invalid.");
      let highest = -Infinity;
      for (const vertex of vertices) highest = Math.max(highest, vertex);
      const depth = highest - floor;
      const area = cad.getSurfaceArea(treatmentFace);
      if (!Number.isFinite(depth) || depth <= 1e-6 || Math.abs(removed - area * depth) > tolerance) {
        return refuse("The pocket depth or removed volume is invalid.");
      }
      const margin = Math.max(1, depth * 0.01);
      const tool = cad.extrude(treatmentFace, direction.x * (depth + margin), direction.y * (depth + margin), direction.z * (depth + margin));
      const reconstructed = validateSingleSolid(cad, cad.cut(validBase.solid, tool));
      if (!reconstructed.ok) return refuse("The reconstructed pocket is not a valid single solid.");
      const differences = [cad.getVolume(cad.cut(source.solid, reconstructed.solid)), cad.getVolume(cad.cut(reconstructed.solid, source.solid))];
      if (differences.some((value) => !Number.isFinite(value) || Math.abs(value) > tolerance)) {
        return refuse("The reconstructed pocket does not match the source.");
      }
      const lengths = treatmentEdges.map((edge) => cad.curveLength(edge)).sort((a, b) => a - b);
      return { ok: true, features: [...features, {
        kind: "pocket", face: treatmentFace, wallFaces: walls, boundaryEdges: treatmentEdges,
        width: lengths[0], length: lengths[3], depth,
      }] };
    }
    const matches: number[] = [];
    const baseFaces = cad.getSubShapes(validBase.solid, "face");
    for (const edge of cad.getSubShapes(validBase.solid, "edge")) {
      if (cad.curveType(edge) !== "line") continue;
      const adjacent = baseFaces.filter((face) => cad.getSubShapes(face, "edge").some((candidate) => cad.isSame(candidate, edge)));
      if (adjacent.length !== 2 || adjacent.some((face) => cad.surfaceType(face) !== "plane")) continue;
      const length = cad.curveLength(edge);
      if (!Number.isFinite(length) || length <= 0) continue;
      const size = kind === "chamfer" ? Math.sqrt(2 * removed / length) : cylinder!.radius;
      let reconstructed: ShapeHandle | undefined;
      let missing: ShapeHandle | undefined;
      let extra: ShapeHandle | undefined;
      try {
        try {
          reconstructed = kind === "chamfer" ? cad.chamfer(validBase.solid, [edge], size) : cad.fillet(validBase.solid, [edge], size);
        } catch (error) {
          if (error instanceof OcctError && error.code === OcctErrorCode.ConstructionFailed) continue;
          throw error;
        }
        const valid = validateSingleSolid(cad, reconstructed);
        if (!valid.ok) continue;
        missing = cad.cut(source.solid, valid.solid);
        extra = cad.cut(valid.solid, source.solid);
        const differences = [cad.getVolume(missing), cad.getVolume(extra)];
        if (differences.every((value) => Number.isFinite(value) && Math.abs(value) <= tolerance)) matches.push(size);
      } finally {
        if (extra !== undefined) cad.release(extra);
        if (missing !== undefined) cad.release(missing);
        if (reconstructed !== undefined) cad.release(reconstructed);
      }
    }
    if (matches.length !== 1) return refuse("Reconstruction does not identify exactly one base edge.");
    return { ok: true, features: [...features, { kind, face: treatmentFace, boundaryEdges: treatmentEdges, size: matches[0] }] };
  } finally {
    cad.releaseSince(mark);
  }
}

/** Recognized face and edge handles are valid only in the caller's kernel session. */
export function recognizeBoxFeatures(cad: OcctKernel, body: ShapeHandle): BoxFeaturesRecognition {
  return recognizeBoxFeaturesInternal(cad, body, 0);
}

function recognizeBoxFeaturesInternal(cad: OcctKernel, body: ShapeHandle, depth: number): BoxFeaturesRecognition {
  if (depth > 3) return { ok: false, reason: "Too many nested features for conservative recognition." };
  const holes = recognizeBoxHoles(cad, body);
  if (holes.ok) return { ok: true, features: holes.holes };
  const source = validateSingleSolid(cad, body);
  if (!source.ok) return source;
  const faces = cad.getSubShapes(source.solid, "face");
  const planes = faces.filter((face) => cad.surfaceType(face) === "plane");
  const cylinders = faces.filter((face) => cad.surfaceType(face) === "cylinder");

  if (planes.length + cylinders.length === faces.length && planes.length >= 6 && cylinders.length >= 2
    && cylinders.some((face) => {
      const uv = cad.uvBounds(face);
      return [uv.uMin, uv.uMax].every(Number.isFinite) && Math.abs(uv.uMax - uv.uMin - 2 * Math.PI) > 1e-6;
    })) {
    return recognizeBoxFeatureWithOthers(cad, source, faces, planes, cylinders, "fillet", depth);
  }
  const pocketCandidateCount = () => boxPocketCandidates(cad, source.solid, planes, planarNormals(cad, planes)).length;
  if (planes.length >= 11 && cylinders.length >= 1 && planes.length + cylinders.length === faces.length
    && (pocketCandidateCount() === 1 || pocketCandidateCount() === 2)) {
    return recognizeBoxFeatureWithOthers(cad, source, faces, planes, cylinders, "pocket", depth);
  }
  if (planes.length >= 7 && cylinders.length >= 1 && planes.length + cylinders.length === faces.length) {
    return recognizeBoxFeatureWithOthers(cad, source, faces, planes, cylinders, "chamfer", depth);
  }
  if (planes.length >= 12 && cylinders.length === 0 && planes.length === faces.length
    && (pocketCandidateCount() === 1 || pocketCandidateCount() === 2)) {
    return recognizeBoxFeatureWithOthers(cad, source, faces, planes, cylinders, "pocket", depth);
  }
  if (faces.length === 8 && planes.length === 8 && cylinders.length === 0) {
    return recognizeBoxFeatureWithOthers(cad, source, faces, planes, cylinders, "chamfer", depth);
  }

  const recognize = (face: ShapeHandle, kind: "chamfer" | "fillet" | "pocket"): BoxFeaturesRecognition => {
    const refusal = kind === "chamfer" ? DIRECT_CHAMFER_REFUSAL : kind === "fillet" ? DIRECT_FILLET_REFUSAL : DIRECT_POCKET_REFUSAL;
    try {
      const feature = kind === "pocket"
        ? recognizeSingleBoxPocket(cad, source.solid, face)
        : recognizeSingleBoxEdgeTreatment(cad, source.solid, face, kind);
      return { ok: true, features: [feature] };
    } catch (error) {
      if (error instanceof Error && (error.message === refusal || error.message === DELETE_FACES_UNCHANGED_MESSAGE)) {
        return { ok: false, reason: refusal };
      }
      throw error;
    }
  };

  if (faces.length === 7 && planes.length === 6 && cylinders.length === 1) {
    return recognize(cylinders[0], "fillet");
  }
  if (faces.length !== planes.length || (faces.length !== 7 && faces.length !== 11)) {
    return { ok: false, reason: holes.reason };
  }
  const normals = planarNormals(cad, planes);
  if (normals.some((normal) => normal === null)) return { ok: false, reason: "A planar face has an invalid normal." };
  const parallelCount = (index: number) => normals.filter((other, otherIndex) => {
    const normal = normals[index];
    return otherIndex !== index && normal !== null && other !== null
      && Math.abs(normal.x * other.x + normal.y * other.y + normal.z * other.z) > 1 - 1e-7;
  }).length;
  if (faces.length === 7) {
    const candidates = planes.filter((_, index) => parallelCount(index) === 0);
    if (candidates.length !== 1 || normals.filter((_, index) => parallelCount(index) === 1).length !== 6) {
      return { ok: false, reason: DIRECT_CHAMFER_REFUSAL };
    }
    return recognize(candidates[0], "chamfer");
  }

  const candidates = boxPocketCandidates(cad, source.solid, planes, normals);
  if (candidates.length !== 1) return { ok: false, reason: DIRECT_POCKET_REFUSAL };
  return recognize(candidates[0], "pocket");
}
