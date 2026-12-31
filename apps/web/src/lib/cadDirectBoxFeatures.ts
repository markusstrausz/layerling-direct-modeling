import { OcctError, OcctErrorCode, type OcctKernel, type ShapeHandle } from "occt-wasm";
import { deleteFacesSolid } from "@/lib/cadDeleteFaces";
import { validateSingleSolid } from "@/lib/geometryValidationService";

export const DIRECT_CHAMFER_REFUSAL = "The selected face is not a uniquely reconstructible single box chamfer.";
export const DIRECT_FILLET_REFUSAL = "The selected face is not a uniquely reconstructible single box fillet.";
export const DIRECT_HOLE_REFUSAL = "The selected face is not a uniquely reconstructible through hole in a box.";
export const DIRECT_POCKET_REFUSAL = "The selected face is not a uniquely reconstructible rectangular pocket in a box.";

export type RecognizedBoxEdgeTreatment = {
  kind: "chamfer" | "fillet";
  face: ShapeHandle;
  boundaryEdges: ShapeHandle[];
  size: number;
};

export type RecognizedBoxPocket = {
  kind: "pocket";
  face: ShapeHandle;
  wallFaces: ShapeHandle[];
  boundaryEdges: ShapeHandle[];
  depth: number;
  width: number;
  length: number;
};

/**
 * Rebuild a single equal-distance chamfer on a six-plane box. The picked face
 * and the body must belong to the same kernel session. The caller owns the
 * returned handle and should release temporary handles with a checkpoint.
 */
export function resizeSingleBoxChamfer(
  cad: OcctKernel,
  body: ShapeHandle,
  pickedFace: ShapeHandle,
  distance: number,
): ShapeHandle {
  return resizeSingleBoxChamferWithSource(cad, body, pickedFace, distance).solid;
}

export function resizeSingleBoxChamferWithSource(
  cad: OcctKernel,
  body: ShapeHandle,
  pickedFace: ShapeHandle,
  distance: number,
): { solid: ShapeHandle; sourceSize: number } {
  return resizeSingleBoxEdgeTreatment(cad, body, pickedFace, distance, "chamfer");
}

export function resizeSingleBoxFillet(
  cad: OcctKernel,
  body: ShapeHandle,
  pickedFace: ShapeHandle,
  radius: number,
): ShapeHandle {
  return resizeSingleBoxEdgeTreatment(cad, body, pickedFace, radius, "fillet").solid;
}

export function resizeSingleBoxThroughHole(
  cad: OcctKernel,
  body: ShapeHandle,
  pickedFace: ShapeHandle,
  radius: number,
): ShapeHandle {
  if (!Number.isFinite(radius) || radius <= 0) throw new Error("Hole radius must be positive and finite.");
  const source = validateSingleSolid(cad, body);
  if (!source.ok) throw new Error(source.reason);
  const faces = cad.getSubShapes(source.solid, "face");
  if (faces.length !== 7 || !faces.some((face) => cad.isSame(face, pickedFace))
    || faces.some((face) => cad.surfaceType(face) !== (cad.isSame(face, pickedFace) ? "cylinder" : "plane"))) {
    throw new Error(DIRECT_HOLE_REFUSAL);
  }
  const surface = cad.surfaceData(pickedFace);
  if (surface.kind !== "cylinder" || !Number.isFinite(surface.radius) || surface.radius <= 0) throw new Error(DIRECT_HOLE_REFUSAL);
  const bounds = cad.uvBounds(pickedFace);
  if (Math.abs(bounds.uMax - bounds.uMin - 2 * Math.PI) > 1e-6) throw new Error(DIRECT_HOLE_REFUSAL);
  const base = recoverBoxWithoutFace(cad, source.solid, pickedFace, DIRECT_HOLE_REFUSAL);
  const length = Math.hypot(surface.axis.x, surface.axis.y, surface.axis.z);
  if (!Number.isFinite(length) || length < 1e-8) throw new Error(DIRECT_HOLE_REFUSAL);
  const axis = { x: surface.axis.x / length, y: surface.axis.y / length, z: surface.axis.z / length };
  const projections = cad.getSubShapes(base.solid, "vertex").map((vertex) => {
    const point = cad.vertexPosition(vertex);
    return (point.x - surface.location.x) * axis.x
      + (point.y - surface.location.y) * axis.y
      + (point.z - surface.location.z) * axis.z;
  });
  if (projections.length !== 8 || projections.some((value) => !Number.isFinite(value))) throw new Error(DIRECT_HOLE_REFUSAL);
  const minimum = Math.min(...projections);
  const height = Math.max(...projections) - minimum;
  if (height <= 1e-6) throw new Error(DIRECT_HOLE_REFUSAL);
  const margin = Math.max(1, height * 0.01);
  const makeCut = (size: number) => {
    const cylinder = cad.makeCylinder(size, height + 2 * margin);
    const turn = Math.acos(Math.max(-1, Math.min(1, axis.z)));
    const crossLength = Math.hypot(axis.x, axis.y);
    const rotated = turn < 1e-10 ? cylinder : cad.rotate(cylinder, {
      point: { x: 0, y: 0, z: 0 },
      direction: crossLength < 1e-10 ? { x: 1, y: 0, z: 0 } : { x: -axis.y / crossLength, y: axis.x / crossLength, z: 0 },
    }, turn);
    const start = minimum - margin;
    const positioned = cad.translate(rotated,
      surface.location.x + axis.x * start,
      surface.location.y + axis.y * start,
      surface.location.z + axis.z * start);
    return cad.cut(base.solid, positioned);
  };
  const tolerance = Math.max(1e-7, base.volume * 1e-8);
  const reconstructed = makeCut(surface.radius);
  const validOriginal = validateSingleSolid(cad, reconstructed);
  if (!validOriginal.ok
    || Math.abs(cad.getVolume(cad.cut(source.solid, validOriginal.solid))) > tolerance
    || Math.abs(cad.getVolume(cad.cut(validOriginal.solid, source.solid))) > tolerance
    || Math.abs(validOriginal.volume - (base.volume - Math.PI * surface.radius ** 2 * height)) > tolerance) {
    throw new Error(DIRECT_HOLE_REFUSAL);
  }
  const result = validateSingleSolid(cad, makeCut(radius));
  if (!result.ok || Math.abs(result.volume - (base.volume - Math.PI * radius ** 2 * height)) > tolerance) {
    throw new Error("The new hole would not remain a contained through hole.");
  }
  return result.solid;
}

export function resizeSingleBoxPocket(
  cad: OcctKernel,
  body: ShapeHandle,
  pickedFace: ShapeHandle,
  depth: number,
): ShapeHandle {
  return resizeSingleBoxPocketWithSource(cad, body, pickedFace, depth).solid;
}

export function resizeSingleBoxPocketWithSource(
  cad: OcctKernel,
  body: ShapeHandle,
  pickedFace: ShapeHandle,
  depth: number,
): { solid: ShapeHandle; sourceSize: number } {
  if (!Number.isFinite(depth) || depth <= 0) throw new Error("Pocket depth must be positive and finite.");
  const pocket = identifySingleBoxPocket(cad, body, pickedFace);
  const result = validateSingleSolid(cad, pocket.cutAtDepth(depth));
  if (!result.ok || Math.abs(result.volume - (pocket.baseVolume - pocket.area * depth)) > pocket.tolerance) {
    throw new Error("The new pocket would not remain a contained blind pocket.");
  }
  return { solid: result.solid, sourceSize: pocket.oldDepth };
}

export function recognizeSingleBoxPocket(cad: OcctKernel, body: ShapeHandle, pickedFace: ShapeHandle): RecognizedBoxPocket {
  const pocket = identifySingleBoxPocket(cad, body, pickedFace);
  const lengths = pocket.edges.map((edge) => cad.curveLength(edge)).sort((a, b) => a - b);
  const tolerance = Math.max(1e-6, lengths[3] * 1e-8);
  if (lengths.some((length) => !Number.isFinite(length) || length <= 0)
    || Math.abs(lengths[0] - lengths[1]) > tolerance || Math.abs(lengths[2] - lengths[3]) > tolerance) {
    throw new Error(DIRECT_POCKET_REFUSAL);
  }
  return {
    kind: "pocket",
    face: pickedFace,
    wallFaces: pocket.neighbors,
    boundaryEdges: pocket.edges,
    depth: pocket.oldDepth,
    width: lengths[0],
    length: lengths[3],
  };
}

function identifySingleBoxPocket(cad: OcctKernel, body: ShapeHandle, pickedFace: ShapeHandle) {
  const source = validateSingleSolid(cad, body);
  if (!source.ok) throw new Error(source.reason);
  const faces = cad.getSubShapes(source.solid, "face");
  if (faces.length !== 11 || !faces.some((face) => cad.isSame(face, pickedFace))
    || faces.some((face) => cad.surfaceType(face) !== "plane")) throw new Error(DIRECT_POCKET_REFUSAL);
  const edges = cad.getSubShapes(pickedFace, "edge");
  if (edges.length !== 4 || edges.some((edge) => cad.curveType(edge) !== "line")) throw new Error(DIRECT_POCKET_REFUSAL);
  const directions = edges.map((edge) => {
    const vertices = cad.getSubShapes(edge, "vertex");
    if (vertices.length !== 2) throw new Error(DIRECT_POCKET_REFUSAL);
    const a = cad.vertexPosition(vertices[0]);
    const b = cad.vertexPosition(vertices[1]);
    const length = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    if (!Number.isFinite(length) || length < 1e-8) throw new Error(DIRECT_POCKET_REFUSAL);
    return { x: (b.x - a.x) / length, y: (b.y - a.y) / length, z: (b.z - a.z) / length };
  });
  if (directions.some((direction, index) => {
    const products = directions.filter((_, other) => other !== index)
      .map((other) => Math.abs(direction.x * other.x + direction.y * other.y + direction.z * other.z));
    return products.filter((dot) => dot > 1 - 1e-7).length !== 1
      || products.filter((dot) => dot < 1e-7).length !== 2;
  })) throw new Error(DIRECT_POCKET_REFUSAL);
  const neighbors: ShapeHandle[] = [];
  for (const edge of edges) {
    const adjacent = faces.filter((candidate) => !cad.isSame(candidate, pickedFace)
      && cad.getSubShapes(candidate, "edge").some((other) => cad.isSame(other, edge)));
    if (adjacent.length !== 1 || neighbors.some((candidate) => cad.isSame(candidate, adjacent[0]))) {
      throw new Error(DIRECT_POCKET_REFUSAL);
    }
    neighbors.push(adjacent[0]);
  }
  const bounds = cad.uvBounds(pickedFace);
  const u = (bounds.uMin + bounds.uMax) / 2;
  const v = (bounds.vMin + bounds.vMax) / 2;
  const normal = cad.surfaceNormal(pickedFace, u, v);
  const norm = Math.hypot(normal.x, normal.y, normal.z);
  if (!Number.isFinite(norm) || norm < 1e-8) throw new Error(DIRECT_POCKET_REFUSAL);
  const direction = { x: normal.x / norm, y: normal.y / norm, z: normal.z / norm };
  const base = recoverBoxWithoutFaces(cad, source.solid, [pickedFace, ...neighbors], DIRECT_POCKET_REFUSAL);
  const projection = (point: { x: number; y: number; z: number }) =>
    point.x * direction.x + point.y * direction.y + point.z * direction.z;
  const vertices = cad.getSubShapes(base.solid, "vertex").map((vertex) => projection(cad.vertexPosition(vertex)));
  if (vertices.length !== 8 || vertices.some((value) => !Number.isFinite(value))) throw new Error(DIRECT_POCKET_REFUSAL);
  const top = Math.max(...vertices);
  const oldDepth = top - projection(cad.pointOnSurface(pickedFace, u, v));
  const area = cad.getSurfaceArea(pickedFace);
  if (!(oldDepth > 1e-6) || !Number.isFinite(area) || area <= 1e-6) throw new Error(DIRECT_POCKET_REFUSAL);
  const margin = Math.max(1, oldDepth * 0.01);
  const cutAtDepth = (size: number) => {
    const shift = oldDepth - size;
    const bottom = cad.translate(pickedFace, direction.x * shift, direction.y * shift, direction.z * shift);
    const tool = cad.extrude(bottom, direction.x * (size + margin), direction.y * (size + margin), direction.z * (size + margin));
    return cad.cut(base.solid, tool);
  };
  const tolerance = Math.max(1e-7, base.volume * 1e-8);
  const reconstructed = validateSingleSolid(cad, cutAtDepth(oldDepth));
  if (!reconstructed.ok
    || Math.abs(cad.getVolume(cad.cut(source.solid, reconstructed.solid))) > tolerance
    || Math.abs(cad.getVolume(cad.cut(reconstructed.solid, source.solid))) > tolerance
    || Math.abs(reconstructed.volume - (base.volume - area * oldDepth)) > tolerance) {
    throw new Error(DIRECT_POCKET_REFUSAL);
  }
  return { edges, neighbors, oldDepth, area, tolerance, baseVolume: base.volume, cutAtDepth };
}

export function recognizeSingleBoxEdgeTreatment(
  cad: OcctKernel,
  body: ShapeHandle,
  pickedFace: ShapeHandle,
  kind: "chamfer" | "fillet",
): RecognizedBoxEdgeTreatment {
  const treatment = identifySingleBoxEdgeTreatment(cad, body, pickedFace, kind);
  return { kind, face: pickedFace, boundaryEdges: cad.getSubShapes(pickedFace, "edge"), size: treatment.oldDistance };
}

function resizeSingleBoxEdgeTreatment(
  cad: OcctKernel,
  body: ShapeHandle,
  pickedFace: ShapeHandle,
  distance: number,
  kind: "chamfer" | "fillet",
): { solid: ShapeHandle; sourceSize: number } {
  if (!Number.isFinite(distance) || distance <= 0) throw new Error("Edge treatment size must be positive and finite.");
  const treatment = identifySingleBoxEdgeTreatment(cad, body, pickedFace, kind);
  const result = kind === "chamfer"
    ? cad.chamfer(treatment.base, [treatment.edge], distance)
    : cad.fillet(treatment.base, [treatment.edge], distance);
  const validResult = validateSingleSolid(cad, result);
  if (!validResult.ok) throw new Error(validResult.reason);
  const coefficient = kind === "chamfer" ? 1 / 2 : 1 - Math.PI / 4;
  const expectedVolume = treatment.baseVolume - cad.curveLength(treatment.edge) * distance * distance * coefficient;
  if (!(expectedVolume > 0) || Math.abs(validResult.volume - expectedVolume) > treatment.tolerance) {
    throw new Error("The new edge treatment did not produce the expected volume.");
  }
  return { solid: validResult.solid, sourceSize: treatment.oldDistance };
}

function identifySingleBoxEdgeTreatment(
  cad: OcctKernel,
  body: ShapeHandle,
  pickedFace: ShapeHandle,
  kind: "chamfer" | "fillet",
) {
  const refusal = kind === "chamfer" ? DIRECT_CHAMFER_REFUSAL : DIRECT_FILLET_REFUSAL;
  const source = validateSingleSolid(cad, body);
  if (!source.ok) throw new Error(source.reason);
  const faces = cad.getSubShapes(source.solid, "face");
  if (faces.length !== 7 || !faces.some((face) => cad.isSame(face, pickedFace))
    || faces.some((face) => cad.surfaceType(face) !== (cad.isSame(face, pickedFace) && kind === "fillet" ? "cylinder" : "plane"))) {
    throw new Error(refusal);
  }
  const cylinder = kind === "fillet" ? cad.getFaceCylinderData(pickedFace) : null;
  if (kind === "fillet" && (!cylinder || !Number.isFinite(cylinder.radius) || cylinder.radius <= 0)) throw new Error(refusal);
  const validBase = recoverBoxWithoutFace(cad, source.solid, pickedFace, refusal);
  const edges = cad.getSubShapes(validBase.solid, "edge");
  const removedVolume = validBase.volume - source.volume;
  const tolerance = Math.max(1e-7, validBase.volume * 1e-8);
  if (!(removedVolume > tolerance)) throw new Error(refusal);
  const matches: Array<{ edge: ShapeHandle; oldDistance: number }> = [];
  for (const edge of edges) {
    const length = cad.curveLength(edge);
    if (!Number.isFinite(length) || length <= 0) continue;
    const oldDistance = kind === "chamfer" ? Math.sqrt(2 * removedVolume / length) : cylinder!.radius;
    let reconstructed: ShapeHandle | undefined;
    let missing: ShapeHandle | undefined;
    let extra: ShapeHandle | undefined;
    try {
      try {
        reconstructed = kind === "chamfer"
          ? cad.chamfer(validBase.solid, [edge], oldDistance)
          : cad.fillet(validBase.solid, [edge], oldDistance);
      } catch (error) {
        if (error instanceof OcctError && error.code === OcctErrorCode.ConstructionFailed) continue;
        throw error;
      }
      const valid = validateSingleSolid(cad, reconstructed);
      if (!valid.ok) continue;
      missing = cad.cut(source.solid, valid.solid);
      extra = cad.cut(valid.solid, source.solid);
      if (Math.abs(cad.getVolume(missing)) <= tolerance && Math.abs(cad.getVolume(extra)) <= tolerance) {
        matches.push({ edge, oldDistance });
      }
    } finally {
      if (extra !== undefined) cad.release(extra);
      if (missing !== undefined) cad.release(missing);
      if (reconstructed !== undefined) cad.release(reconstructed);
    }
  }
  if (matches.length !== 1) throw new Error(refusal);
  return { base: validBase.solid, baseVolume: validBase.volume, tolerance, ...matches[0] };
}

function recoverBoxWithoutFace(cad: OcctKernel, solid: ShapeHandle, pickedFace: ShapeHandle, refusal: string) {
  return recoverBoxWithoutFaces(cad, solid, [pickedFace], refusal);
}

function recoverBoxWithoutFaces(cad: OcctKernel, solid: ShapeHandle, pickedFaces: ShapeHandle[], refusal: string) {
  const base = deleteFacesSolid(cad, solid, pickedFaces);
  const validBase = validateSingleSolid(cad, base);
  if (!validBase.ok) throw new Error(validBase.reason);
  const baseFaces = cad.getSubShapes(validBase.solid, "face");
  const edges = cad.getSubShapes(validBase.solid, "edge");
  if (baseFaces.length !== 6 || edges.length !== 12
    || baseFaces.some((face) => cad.surfaceType(face) !== "plane")
    || edges.some((edge) => cad.curveType(edge) !== "line")) {
    throw new Error(refusal);
  }
  const normals = baseFaces.map((face) => {
    const uv = cad.uvBounds(face);
    const normal = cad.surfaceNormal(face, (uv.uMin + uv.uMax) / 2, (uv.vMin + uv.vMax) / 2);
    const length = Math.hypot(normal.x, normal.y, normal.z);
    if (!Number.isFinite(length) || length < 1e-8) throw new Error(refusal);
    return { x: normal.x / length, y: normal.y / length, z: normal.z / length };
  });
  if (normals.some((normal, index) => {
    const products = normals.filter((_, other) => other !== index)
      .map((other) => Math.abs(normal.x * other.x + normal.y * other.y + normal.z * other.z));
    return products.filter((dot) => dot > 1 - 1e-7).length !== 1
      || products.filter((dot) => dot < 1e-7).length !== 4;
  })) throw new Error(refusal);

  return validBase;
}
