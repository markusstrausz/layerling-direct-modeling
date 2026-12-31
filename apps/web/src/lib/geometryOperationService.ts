import { dropOcctKernel, loadBrepWithOcct, occtKernel } from "@/lib/brepKernel";
import { isKernelMemoryFault } from "@/lib/kernelFault";
import { validateSingleSolid } from "@/lib/geometryValidationService";
import { fromBrepSafe } from "@/lib/cadBrepSafety";
import { DIRECT_CHAMFER_REFUSAL, DIRECT_FILLET_REFUSAL, DIRECT_HOLE_REFUSAL, DIRECT_POCKET_REFUSAL, resizeSingleBoxChamferWithSource, resizeSingleBoxFillet, resizeSingleBoxThroughHole, resizeSingleBoxPocketWithSource, type RecognizedBoxEdgeTreatment } from "@/lib/cadDirectBoxFeatures";
import { recognizeBoxFeatures, type RecognizedBoxFeature } from "@/lib/cadDirectFeatureRecognition";
import { deleteFacesSolid, DELETE_FACES_UNCHANGED_MESSAGE } from "@/lib/cadDeleteFaces";
import type { DirectFaceSelection, DirectModelingResult } from "@/lib/directModeling";
import type { WorkplaneShape } from "@/types/layerling";
import { OcctError, OcctErrorCode, type ShapeHandle } from "occt-wasm";
import * as THREE from "three";

type Point3 = { x: number; y: number; z: number };

function validateAndBuildPlanarFaces(
  kernel: import("occt-wasm").OcctKernel,
  vertices: Point3[],
  quads: number[][],
): ShapeHandle[] | null {
  const faces: ShapeHandle[] = [];
  for (const quad of quads) {
    if (quad.length !== 4) return null;
    const [a, b, c, d] = quad;
    const points = [vertices[a], vertices[b], vertices[c], vertices[d]];
    const ab = { x: points[1].x - points[0].x, y: points[1].y - points[0].y, z: points[1].z - points[0].z };
    const ac = { x: points[2].x - points[0].x, y: points[2].y - points[0].y, z: points[2].z - points[0].z };
    const normal = {
      x: ab.y * ac.z - ab.z * ac.y,
      y: ab.z * ac.x - ab.x * ac.z,
      z: ab.x * ac.y - ab.y * ac.x,
    };
    const normalLength = Math.hypot(normal.x, normal.y, normal.z);
    if (!Number.isFinite(normalLength) || normalLength < 1e-8) return null;
    for (const point of points) {
      const offset = {
        x: point.x - points[0].x,
        y: point.y - points[0].y,
        z: point.z - points[0].z,
      };
      if (Math.abs(offset.x * normal.x + offset.y * normal.y + offset.z * normal.z) / normalLength > 1e-7) return null;
    }
    const edges = points.map((point, index) => {
      const end = points[(index + 1) % points.length];
      const length = Math.hypot(end.x - point.x, end.y - point.y, end.z - point.z);
      if (!Number.isFinite(length) || length < 1e-7) return null;
      return kernel.makeLineEdge(point, end);
    });
    if (edges.some((edge) => edge === null)) return null;
    const wire = kernel.makeWire(edges as ShapeHandle[]);
    faces.push(kernel.makeFace(wire));
  }
  return faces;
}

function validateHexahedronTopology(kernel: import("occt-wasm").OcctKernel, solid: ShapeHandle): DirectModelingResult | null {
  const faces = kernel.getSubShapes(solid, "face");
  const edges = kernel.getSubShapes(solid, "edge");
  const shells = kernel.getSubShapes(solid, "shell");
  if (faces.length !== 6) return { ok: false, reason: "The analytic rotation did not produce exactly six faces." };
  if (edges.length !== 12) return { ok: false, reason: "The analytic rotation did not produce exactly twelve edges." };
  if (shells.length !== 1) return { ok: false, reason: "The analytic rotation did not produce one closed shell." };
  if (faces.some((face) => kernel.surfaceType(face) !== "plane")) {
    return { ok: false, reason: "The analytic rotation produced a non-planar face." };
  }
  return null;
}

function rotateLocalShiftToWorld(shape: WorkplaneShape, local: { x: number; y: number; z: number }) {
  const quaternion = new THREE.Quaternion().setFromEuler(new THREE.Euler(
    THREE.MathUtils.degToRad(shape.rotationX ?? 0),
    THREE.MathUtils.degToRad(shape.rotation ?? 0),
    THREE.MathUtils.degToRad(shape.rotationZ ?? 0),
    "XYZ",
  ));
  return new THREE.Vector3(local.x, local.y, local.z).applyQuaternion(quaternion);
}

function hasUnscaledBrep(shape: WorkplaneShape): boolean {
  const frame = shape.kind === "mesh" ? shape.importedMesh : shape.cadBrepFrame;
  if (!frame) return false;
  const original = "baseWidth" in frame
    ? [frame.baseWidth, frame.baseDepth, frame.baseHeight]
    : [frame.width, frame.depth, frame.height];
  const current = [shape.width, shape.depth, shape.height];
  return original.every((value, index) => Number.isFinite(value) && Number.isFinite(current[index])
    && Math.abs(value - current[index]) <= 1e-6);
}

type InspectedFeatureGeometry = {
  faces: Array<{ role: "primary" | "bottom" | "wall"; surface: string; area: number; center: Point3 }>;
  edges: Array<{ curve: string; length: number }>;
};

export type ImportedBoxFeature = InspectedFeatureGeometry & (
  | ({ radius: number; depth: number; axis: Point3; center: Point3 }
    & ({ kind: "through-hole" } | { kind: "blind-hole"; opening: "top" | "bottom" }))
  | { kind: "chamfer"; size: number }
  | { kind: "fillet"; size: number }
  | { kind: "pocket"; width: number; length: number; depth: number }
);

export type ImportedBoxFeatureInspection =
  | { ok: true; features: ImportedBoxFeature[] }
  | { ok: false; reason: string };

function summarizeBoxFeature(kernel: import("occt-wasm").OcctKernel, feature: RecognizedBoxFeature): ImportedBoxFeature {
  const describeFace = (face: ShapeHandle, role: "primary" | "bottom" | "wall") => {
    const center = kernel.getSurfaceCenterOfMass(face);
    const area = kernel.getSurfaceArea(face);
    if (![center.x, center.y, center.z, area].every(Number.isFinite) || area <= 0) {
      throw new Error("Cannot describe a recognized feature face.");
    }
    return { role, surface: kernel.surfaceType(face), area, center };
  };
  const faces = [describeFace(feature.face, "primary")];
  if (feature.kind === "blind-hole") faces.push(describeFace(feature.bottomFace, "bottom"));
  if (feature.kind === "pocket") faces.push(...feature.wallFaces.map((face) => describeFace(face, "wall")));
  const edges = feature.boundaryEdges.map((edge) => {
    const length = kernel.curveLength(edge);
    if (!Number.isFinite(length) || length <= 0) throw new Error("Cannot describe a recognized feature edge.");
    return { curve: kernel.curveType(edge), length };
  });
  const geometry = { faces, edges };
  if (feature.kind === "through-hole" || feature.kind === "blind-hole") {
    const hole = { ...geometry, radius: feature.radius, depth: feature.depth, axis: feature.axis, center: feature.center };
    return feature.kind === "blind-hole"
      ? { ...hole, kind: "blind-hole", opening: feature.opening }
      : { ...hole, kind: "through-hole" };
  }
  if (feature.kind === "pocket") {
    return { ...geometry, kind: feature.kind, width: feature.width, length: feature.length, depth: feature.depth };
  }
  return feature.kind === "chamfer"
    ? { ...geometry, kind: "chamfer", size: feature.size }
    : { ...geometry, kind: "fillet", size: feature.size };
}

export async function inspectImportedBoxFeatures(shape: WorkplaneShape): Promise<ImportedBoxFeatureInspection> {
  const mesh = shape.importedMesh;
  if (shape.kind !== "mesh" || !mesh?.brepStep || !hasUnscaledBrep(shape)
    || shape.locked || shape.hole || shape.cadBrep || shape.cadPrimitiveFrame
    || shape.groupedShapes?.length || shape.groupOperation || shape.parametricSource
    || shape.edgeTreatments?.length || shape.edgeTreatmentHistory?.length
    || shape.mirrorX || shape.mirrorY || shape.mirrorZ
    || shape.rotation !== 0 || (shape.rotationX ?? 0) !== 0 || (shape.rotationZ ?? 0) !== 0) {
    return { ok: false, reason: "Inspection requires an unscaled, unchanged, unlocked STEP-backed solid." };
  }
  await loadBrepWithOcct();
  const kernel = occtKernel();
  if (!kernel) throw new Error("The OpenCascade kernel did not finish loading.");
  const mark = kernel.checkpoint();
  try {
    const result = recognizeBoxFeatures(kernel, kernel.importStep(mesh.brepStep));
    if (!result.ok) return result;
    return { ok: true, features: result.features.map((feature) => summarizeBoxFeature(kernel, feature)) };
  } catch (error) {
    if (isKernelMemoryFault(error)) dropOcctKernel();
    throw error;
  } finally {
    if (occtKernel() === kernel) {
      try {
        kernel.releaseSince(mark);
      } catch (error) {
        if (isKernelMemoryFault(error)) dropOcctKernel();
        throw error;
      }
    }
  }
}

function stepShapeFromSolid(
  kernel: import("occt-wasm").OcctKernel,
  shape: WorkplaneShape,
  solid: ShapeHandle,
): DirectModelingResult {
  const mesh = shape.importedMesh;
  if (!mesh?.brepStep) return { ok: false, reason: "A STEP-backed shape is required." };
  const bounds = kernel.getBoundingBox(solid, false);
  const centerX = (bounds.xmin + bounds.xmax) / 2;
  const centerZ = (bounds.zmin + bounds.zmax) / 2;
  const normalized = kernel.translate(solid, -centerX, -bounds.ymin, -centerZ);
  const validated = validateSingleSolid(kernel, normalized);
  if (!validated.ok) return validated;
  const width = bounds.xmax - bounds.xmin;
  const depth = bounds.zmax - bounds.zmin;
  const height = bounds.ymax - bounds.ymin;
  if (![width, depth, height].every((dimension) => Number.isFinite(dimension) && dimension >= 0.01)) {
    return { ok: false, reason: "The resulting solid is too small." };
  }
  const tessellation = kernel.tessellate(validated.solid);
  if (tessellation.indices.length < 3) return { ok: false, reason: "The resulting solid has no displayable mesh." };
  const positions: number[] = [];
  const normals: number[] = [];
  for (const index of tessellation.indices) {
    const offset = index * 3;
    positions.push(tessellation.positions[offset], tessellation.positions[offset + 1], tessellation.positions[offset + 2]);
    normals.push(tessellation.normals[offset], tessellation.normals[offset + 1], tessellation.normals[offset + 2]);
  }
  const shift = rotateLocalShiftToWorld(shape, { x: centerX, y: bounds.ymin, z: centerZ });
  return {
    ok: true,
    shape: {
      ...shape,
      x: shape.x + shift.x,
      z: shape.z + shift.z,
      elevation: (shape.elevation ?? 0) + shift.y,
      width, depth, height,
      size: Math.max(width, depth),
      importedMesh: {
        ...mesh,
        sourceFormat: mesh.sourceFormat ?? "step",
        positions,
        normals,
        baseWidth: width,
        baseDepth: depth,
        baseHeight: height,
        triangleCount: tessellation.triangleCount,
        partTriangleCounts: undefined,
        storageResourceId: undefined,
        assetId: undefined,
        brepStep: kernel.exportStep(validated.solid),
      },
    },
  };
}

export async function resizeImportedBoxChamfer(
  shape: WorkplaneShape,
  face: DirectFaceSelection,
  distance: number,
): Promise<DirectModelingResult> {
  return resizeImportedBoxEdgeTreatment(shape, face, distance, "chamfer");
}

export async function resizeImportedBoxFillet(
  shape: WorkplaneShape,
  face: DirectFaceSelection,
  radius: number,
): Promise<DirectModelingResult> {
  return resizeImportedBoxEdgeTreatment(shape, face, radius, "fillet");
}

export async function resizeImportedBoxHole(
  shape: WorkplaneShape,
  face: DirectFaceSelection,
  radius: number,
): Promise<DirectModelingResult> {
  return resizeImportedBoxEdgeTreatment(shape, face, radius, "hole");
}

export async function resizeImportedBoxPocket(
  shape: WorkplaneShape,
  face: DirectFaceSelection,
  depth: number,
): Promise<DirectModelingResult> {
  return resizeImportedBoxEdgeTreatment(shape, face, depth, "pocket");
}

function sameFaceGeometry(kernel: import("occt-wasm").OcctKernel, first: ShapeHandle, second: ShapeHandle): boolean {
  const area = kernel.getSurfaceArea(first);
  const differences = [
    kernel.getSurfaceArea(kernel.cut(first, second)),
    kernel.getSurfaceArea(kernel.cut(second, first)),
  ];
  return Number.isFinite(area) && area > 0
    && differences.every((value) => Number.isFinite(value) && Math.abs(value) <= Math.max(1e-8, area * 1e-8));
}

function resizeIndependentBoxThroughHole(
  kernel: import("occt-wasm").OcctKernel,
  solid: ShapeHandle,
  face: ShapeHandle,
  radius: number,
): ShapeHandle {
  const recognition = recognizeBoxFeatures(kernel, solid);
  if (!recognition.ok || recognition.features.some((feature) => feature.kind !== "through-hole" && feature.kind !== "chamfer")) {
    throw new Error(DIRECT_HOLE_REFUSAL);
  }
  const holes = recognition.features.filter((feature) => feature.kind === "through-hole");
  const chamfers = recognition.features.filter((feature): feature is RecognizedBoxEdgeTreatment => feature.kind === "chamfer");
  if (holes.length === 0 || chamfers.length > 1 || (holes.length < 2 && chamfers.length === 0)) throw new Error(DIRECT_HOLE_REFUSAL);
  const matches = holes.filter((hole) => kernel.isSame(hole.face, face));
  if (matches.length !== 1) throw new Error(DIRECT_HOLE_REFUSAL);
  const selected = matches[0];
  const axis = Math.abs(selected.axis.x) > 0.5 ? "x" : Math.abs(selected.axis.y) > 0.5 ? "y" : "z";
  const perpendicular = axis === "x" ? ["y", "z"] as const : axis === "y" ? ["x", "z"] as const : ["x", "y"] as const;
  const bounds = kernel.getBoundingBox(solid, false);
  const ranges = { x: [bounds.xmin, bounds.xmax], y: [bounds.ymin, bounds.ymax], z: [bounds.zmin, bounds.zmax] };
  const tolerance = Math.max(1e-6, Math.max(bounds.xmax - bounds.xmin, bounds.ymax - bounds.ymin, bounds.zmax - bounds.zmin) * 1e-8);
  if (!Number.isFinite(radius) || radius <= tolerance
    || perpendicular.some((key) => selected.center[key] - radius <= ranges[key][0] + tolerance
      || selected.center[key] + radius >= ranges[key][1] - tolerance)
    || holes.some((hole) => hole !== selected
      && Math.hypot(...perpendicular.map((key) => selected.center[key] - hole.center[key])) <= radius + hole.radius + tolerance)) {
    throw new Error(DIRECT_HOLE_REFUSAL);
  }
  const base = validateSingleSolid(kernel, deleteFacesSolid(kernel, solid, [face]));
  if (!base.ok) throw new Error(DIRECT_HOLE_REFUSAL);
  const margin = Math.max(1, selected.depth * 0.01);
  const cutAtRadius = (size: number) => {
    const cylinder = kernel.makeCylinder(size, selected.depth + 2 * margin);
    const oriented = axis === "x" ? kernel.rotate(cylinder, {
      point: { x: 0, y: 0, z: 0 }, direction: { x: 0, y: 1, z: 0 },
    }, Math.PI / 2) : axis === "y" ? kernel.rotate(cylinder, {
      point: { x: 0, y: 0, z: 0 }, direction: { x: 1, y: 0, z: 0 },
    }, -Math.PI / 2) : cylinder;
    return kernel.cut(base.solid, kernel.translate(oriented,
      selected.center.x - (axis === "x" ? margin : 0),
      selected.center.y - (axis === "y" ? margin : 0),
      selected.center.z - (axis === "z" ? margin : 0)));
  };
  const restored = validateSingleSolid(kernel, cutAtRadius(selected.radius));
  if (!restored.ok) throw new Error(DIRECT_HOLE_REFUSAL);
  const volumeTolerance = Math.max(1e-7, restored.volume * 1e-8);
  const differences = [kernel.getVolume(kernel.cut(solid, restored.solid)), kernel.getVolume(kernel.cut(restored.solid, solid))];
  if (differences.some((value) => !Number.isFinite(value) || Math.abs(value) > volumeTolerance)) throw new Error(DIRECT_HOLE_REFUSAL);
  const result = validateSingleSolid(kernel, cutAtRadius(radius));
  if (!result.ok || Math.abs(result.volume - (base.volume - Math.PI * radius ** 2 * selected.depth)) > volumeTolerance) {
    throw new Error(DIRECT_HOLE_REFUSAL);
  }
  const checked = recognizeBoxFeatures(kernel, result.solid);
  if (!checked.ok || checked.features.length !== recognition.features.length) throw new Error(DIRECT_HOLE_REFUSAL);
  const resultHoles = checked.features.filter((feature) => feature.kind === "through-hole");
  const resultChamfers = checked.features.filter((feature): feature is RecognizedBoxEdgeTreatment => feature.kind === "chamfer");
  if (resultHoles.length !== holes.length || resultChamfers.length !== chamfers.length) throw new Error(DIRECT_HOLE_REFUSAL);
  for (const hole of holes) {
    const expectedRadius = hole === selected ? radius : hole.radius;
    const corresponding = resultHoles.filter((candidate) =>
      Math.hypot(candidate.center.x - hole.center.x, candidate.center.y - hole.center.y, candidate.center.z - hole.center.z) <= tolerance
      && Math.abs(candidate.radius - expectedRadius) <= tolerance && Math.abs(candidate.depth - hole.depth) <= tolerance
      && Math.abs(candidate.axis.x * hole.axis.x + candidate.axis.y * hole.axis.y + candidate.axis.z * hole.axis.z) >= 1 - 1e-8);
    if (corresponding.length !== 1) throw new Error(DIRECT_HOLE_REFUSAL);
  }
  if (chamfers.length === 1) {
    const original = chamfers[0];
    const changed = resultChamfers[0];
    if (Math.abs(original.size - changed.size) > tolerance || !sameFaceGeometry(kernel, original.face, changed.face)) {
      throw new Error(DIRECT_HOLE_REFUSAL);
    }
  }
  return result.solid;
}

function resizeBoxChamferWithFillet(
  kernel: import("occt-wasm").OcctKernel,
  solid: ShapeHandle,
  face: ShapeHandle,
  distance: number,
): { solid: ShapeHandle; sourceSize: number } {
  const recognition = recognizeBoxFeatures(kernel, solid);
  if (!recognition.ok || recognition.features.length !== 2) throw new Error(DIRECT_CHAMFER_REFUSAL);
  const chamfer = recognition.features.find((feature) => feature.kind === "chamfer");
  const fillet = recognition.features.find((feature) => feature.kind === "fillet");
  if (!chamfer || !fillet || !("size" in chamfer) || !("size" in fillet)
    || !kernel.isSame(chamfer.face, face)) throw new Error(DIRECT_CHAMFER_REFUSAL);
  const source = validateSingleSolid(kernel, solid);
  const base = validateSingleSolid(kernel, deleteFacesSolid(kernel, solid, [face]));
  if (!source.ok || !base.ok) throw new Error(DIRECT_CHAMFER_REFUSAL);
  const tolerance = Math.max(1e-7, source.volume * 1e-8);
  const baseFaces = kernel.getSubShapes(base.solid, "face");
  const matches: ShapeHandle[] = [];
  for (const edge of kernel.getSubShapes(base.solid, "edge")) {
    if (kernel.curveType(edge) !== "line") continue;
    const adjacent = baseFaces.filter((candidate) =>
      kernel.getSubShapes(candidate, "edge").some((boundary) => kernel.isSame(boundary, edge)));
    if (adjacent.length !== 2 || adjacent.some((candidate) => kernel.surfaceType(candidate) !== "plane")) continue;
    let restored: ShapeHandle | undefined;
    try {
      try {
        restored = kernel.chamfer(base.solid, [edge], chamfer.size);
      } catch (error) {
        if (error instanceof OcctError && error.code === OcctErrorCode.ConstructionFailed) continue;
        throw error;
      }
      const valid = validateSingleSolid(kernel, restored);
      if (!valid.ok) continue;
      const missing = kernel.cut(solid, valid.solid);
      const extra = kernel.cut(valid.solid, solid);
      try {
        const differences = [kernel.getVolume(missing), kernel.getVolume(extra)];
        if (differences.every((value) => Number.isFinite(value) && Math.abs(value) <= tolerance)) matches.push(edge);
      } finally {
        kernel.release(extra);
        kernel.release(missing);
      }
    } finally {
      if (restored !== undefined) kernel.release(restored);
    }
  }
  if (matches.length !== 1) throw new Error(DIRECT_CHAMFER_REFUSAL);
  let newShape: ShapeHandle;
  try {
    newShape = kernel.chamfer(base.solid, [matches[0]], distance);
  } catch (error) {
    if (error instanceof OcctError && error.code === OcctErrorCode.ConstructionFailed) throw new Error(DIRECT_CHAMFER_REFUSAL);
    throw error;
  }
  const changed = validateSingleSolid(kernel, newShape);
  if (!changed.ok) throw new Error(DIRECT_CHAMFER_REFUSAL);
  const checked = recognizeBoxFeatures(kernel, changed.solid);
  if (!checked.ok || checked.features.length !== 2) throw new Error(DIRECT_CHAMFER_REFUSAL);
  const resultChamfer = checked.features.find((feature) => feature.kind === "chamfer");
  const resultFillet = checked.features.find((feature) => feature.kind === "fillet");
  if (!resultChamfer || !resultFillet || !("size" in resultChamfer) || !("size" in resultFillet)
    || Math.abs(resultChamfer.size - distance) > Math.max(1e-6, distance * 1e-8)
    || Math.abs(resultFillet.size - fillet.size) > 1e-6) throw new Error(DIRECT_CHAMFER_REFUSAL);
  if (!sameFaceGeometry(kernel, fillet.face, resultFillet.face)) throw new Error(DIRECT_CHAMFER_REFUSAL);
  return { solid: changed.solid, sourceSize: chamfer.size };
}

function resizeBoxPocketWithHole(
  kernel: import("occt-wasm").OcctKernel,
  solid: ShapeHandle,
  face: ShapeHandle,
  depth: number,
): { solid: ShapeHandle; sourceSize: number } {
  const recognition = recognizeBoxFeatures(kernel, solid);
  if (!recognition.ok || recognition.features.length !== 2) throw new Error(DIRECT_POCKET_REFUSAL);
  const pocket = recognition.features.find((feature) => feature.kind === "pocket");
  const hole = recognition.features.find((feature) => feature.kind === "through-hole");
  if (!pocket || pocket.kind !== "pocket" || !hole || hole.kind !== "through-hole"
    || !kernel.isSame(pocket.face, face)) throw new Error(DIRECT_POCKET_REFUSAL);
  const source = validateSingleSolid(kernel, solid);
  const base = validateSingleSolid(kernel, deleteFacesSolid(kernel, solid, [face, ...pocket.wallFaces]));
  if (!source.ok || !base.ok) throw new Error(DIRECT_POCKET_REFUSAL);
  const uv = kernel.uvBounds(face);
  const normal = kernel.surfaceNormal(face, (uv.uMin + uv.uMax) / 2, (uv.vMin + uv.vMax) / 2);
  const length = Math.hypot(normal.x, normal.y, normal.z);
  const area = kernel.getSurfaceArea(face);
  if (!Number.isFinite(length) || length < 1e-8 || !Number.isFinite(area) || area <= 0) throw new Error(DIRECT_POCKET_REFUSAL);
  const direction = { x: normal.x / length, y: normal.y / length, z: normal.z / length };
  const margin = Math.max(1, pocket.depth * 0.01);
  const cutAtDepth = (size: number) => {
    const shift = pocket.depth - size;
    const floor = kernel.translate(face, direction.x * shift, direction.y * shift, direction.z * shift);
    const tool = kernel.extrude(floor, direction.x * (size + margin), direction.y * (size + margin), direction.z * (size + margin));
    return kernel.cut(base.solid, tool);
  };
  const tolerance = Math.max(1e-7, source.volume * 1e-8);
  const restored = validateSingleSolid(kernel, cutAtDepth(pocket.depth));
  if (!restored.ok) throw new Error(DIRECT_POCKET_REFUSAL);
  const originalDifferences = [kernel.getVolume(kernel.cut(solid, restored.solid)), kernel.getVolume(kernel.cut(restored.solid, solid))];
  if (originalDifferences.some((value) => !Number.isFinite(value) || Math.abs(value) > tolerance)) throw new Error(DIRECT_POCKET_REFUSAL);
  const result = validateSingleSolid(kernel, cutAtDepth(depth));
  if (!result.ok || Math.abs(result.volume - (base.volume - area * depth)) > tolerance) throw new Error(DIRECT_POCKET_REFUSAL);
  const checked = recognizeBoxFeatures(kernel, result.solid);
  if (!checked.ok || checked.features.length !== 2) throw new Error(DIRECT_POCKET_REFUSAL);
  const resultPocket = checked.features.find((feature) => feature.kind === "pocket");
  const resultHole = checked.features.find((feature) => feature.kind === "through-hole");
  if (!resultPocket || resultPocket.kind !== "pocket" || !resultHole || resultHole.kind !== "through-hole"
    || Math.abs(resultPocket.depth - depth) > 1e-6
    || Math.abs(resultHole.radius - hole.radius) > 1e-6
    || Math.abs(resultHole.depth - hole.depth) > 1e-6
    || Math.hypot(resultHole.center.x - hole.center.x, resultHole.center.y - hole.center.y, resultHole.center.z - hole.center.z) > 1e-6
    || Math.abs(resultHole.axis.x * hole.axis.x + resultHole.axis.y * hole.axis.y + resultHole.axis.z * hole.axis.z) < 1 - 1e-8) {
    throw new Error(DIRECT_POCKET_REFUSAL);
  }
  if (!sameFaceGeometry(kernel, hole.face, resultHole.face)) throw new Error(DIRECT_POCKET_REFUSAL);
  return { solid: result.solid, sourceSize: pocket.depth };
}

async function resizeImportedBoxEdgeTreatment(
  shape: WorkplaneShape,
  face: DirectFaceSelection,
  distance: number,
  kind: "chamfer" | "fillet" | "hole" | "pocket",
): Promise<DirectModelingResult> {
  const mesh = shape.importedMesh;
  if (shape.id !== face.shapeId || shape.kind !== "mesh" || !mesh?.brepStep
    || shape.locked || shape.hole || shape.cadBrep || shape.cadPrimitiveFrame
    || shape.groupedShapes?.length || shape.groupOperation || shape.parametricSource
    || shape.edgeTreatments?.length || shape.edgeTreatmentHistory?.length
    || shape.mirrorX || shape.mirrorY || shape.mirrorZ
    || shape.rotation !== 0 || (shape.rotationX ?? 0) !== 0 || (shape.rotationZ ?? 0) !== 0
    || ![shape.width, shape.depth, shape.height, mesh.baseWidth, mesh.baseDepth, mesh.baseHeight].every(Number.isFinite)
    || Math.abs(shape.width - mesh.baseWidth) > 1e-6
    || Math.abs(shape.depth - mesh.baseDepth) > 1e-6
    || Math.abs(shape.height - mesh.baseHeight) > 1e-6
    || !face.pointLocal || !face.normalLocal || !Number.isFinite(distance) || distance <= 0) {
    return { ok: false, reason: "Edge treatment editing requires an unscaled, unchanged STEP-backed solid and a selected face." };
  }
  await loadBrepWithOcct();
  const kernel = occtKernel();
  if (!kernel) throw new Error("The OpenCascade kernel did not finish loading.");
  const mark = kernel.checkpoint();
  try {
    const body = kernel.importStep(mesh.brepStep);
    const original = validateSingleSolid(kernel, body);
    if (!original.ok) return original;
    const point = { x: face.pointLocal[0], y: face.pointLocal[1], z: face.pointLocal[2] };
    const expected = face.normalLocal;
    const matches = kernel.getSubShapes(original.solid, "face").filter((candidate) => {
      if (kernel.surfaceType(candidate) !== (kind === "chamfer" || kind === "pocket" ? "plane" : "cylinder")) return false;
      const { u, v } = kernel.uvFromPoint(candidate, point);
      if (kernel.classifyPointOnFace(candidate, u, v) === "out") return false;
      const projected = kernel.projectPointOnFace(candidate, point);
      const surface = kernel.surfaceData(candidate);
      const tolerance = surface.kind === "cylinder" ? Math.max(0.02, surface.radius * 0.01) : 0.02;
      if (Math.hypot(projected.x - point.x, projected.y - point.y, projected.z - point.z) > tolerance) return false;
      const normal = kernel.surfaceNormal(candidate, u, v);
      const length = Math.hypot(normal.x, normal.y, normal.z) * Math.hypot(...expected);
      return length > 1e-8 && (normal.x * expected[0] + normal.y * expected[1] + normal.z * expected[2]) / length > (surface.kind === "cylinder" ? 0.99 : 0.999);
    });
    if (matches.length !== 1) return { ok: false, reason: "Could not uniquely identify the selected edge treatment face." };
    const faceCount = kernel.getSubShapes(original.solid, "face").length;
    const edited = kind === "chamfer"
      ? faceCount === 7
        ? resizeSingleBoxChamferWithSource(kernel, original.solid, matches[0], distance)
        : resizeBoxChamferWithFillet(kernel, original.solid, matches[0], distance)
      : kind === "pocket"
        ? faceCount === 11
          ? resizeSingleBoxPocketWithSource(kernel, original.solid, matches[0], distance)
          : resizeBoxPocketWithHole(kernel, original.solid, matches[0], distance)
        : { solid: kind === "fillet"
          ? resizeSingleBoxFillet(kernel, original.solid, matches[0], distance)
          : faceCount === 7
            ? resizeSingleBoxThroughHole(kernel, original.solid, matches[0], distance)
            : resizeIndependentBoxThroughHole(kernel, original.solid, matches[0], distance) };
    const rebuilt = stepShapeFromSolid(kernel, shape, edited.solid);
    if (rebuilt.ok && "sourceSize" in edited) return { ...rebuilt, sourceFeatureSize: edited.sourceSize };
    if (!rebuilt.ok || (kind !== "fillet" && kind !== "hole")) return rebuilt;
    const surface = kernel.surfaceData(matches[0]);
    if (surface.kind !== "cylinder") return { ok: false, reason: "The selected feature is not cylindrical." };
    return {
      ...rebuilt,
      sourceCylinder: {
        radius: surface.radius,
        origin: [surface.location.x, surface.location.y, surface.location.z],
        axis: [surface.axis.x, surface.axis.y, surface.axis.z],
      },
    };
  } catch (error) {
    if (isKernelMemoryFault(error)) dropOcctKernel();
    if (error instanceof Error && (error.message === DIRECT_CHAMFER_REFUSAL || error.message === DIRECT_FILLET_REFUSAL || error.message === DIRECT_HOLE_REFUSAL || error.message === DIRECT_POCKET_REFUSAL || error.message === DELETE_FACES_UNCHANGED_MESSAGE)) {
      return { ok: false, reason: error.message };
    }
    throw error;
  } finally {
    if (occtKernel() === kernel) {
      try { kernel.releaseSince(mark); } catch (error) { if (isKernelMemoryFault(error)) dropOcctKernel(); }
    }
  }
}

function directFaceCandidate(
  kernel: import("occt-wasm").OcctKernel,
  solid: ShapeHandle,
  face: DirectFaceSelection,
): ShapeHandle | null {
  if (!face.pointLocal || !face.normalLocal) return null;
  const point = { x: face.pointLocal[0], y: face.pointLocal[1], z: face.pointLocal[2] };
  const matches = kernel.getSubShapes(solid, "face").filter((candidate) => {
    if (kernel.surfaceType(candidate) !== "plane") return false;
    const { u, v } = kernel.uvFromPoint(candidate, point);
    if (kernel.classifyPointOnFace(candidate, u, v) === "out") return false;
    const projected = kernel.projectPointOnFace(candidate, point);
    if (Math.hypot(projected.x - point.x, projected.y - point.y, projected.z - point.z) > 0.02) return false;
    const normal = kernel.surfaceNormal(candidate, u, v);
    const length = Math.hypot(normal.x, normal.y, normal.z) * Math.hypot(...face.normalLocal!);
    if (length < 1e-8) return false;
    return (normal.x * face.normalLocal![0] + normal.y * face.normalLocal![1] + normal.z * face.normalLocal![2]) / length > 0.999;
  });
  return matches.length === 1 ? matches[0] : null;
}

function faceRotationAxis(
  kernel: import("occt-wasm").OcctKernel,
  faceHandle: ShapeHandle,
  face: DirectFaceSelection,
): { point: { x: number; y: number; z: number }; splitNormal: { x: number; y: number; z: number } } {
  const bounds = kernel.getBoundingBox(faceHandle, false);
  return face.axis === "y"
    ? { point: { x: 0, y: 0, z: (bounds.zmin + bounds.zmax) / 2 }, splitNormal: { x: 0, y: 0, z: 1 } }
    : { point: { x: 0, y: bounds.ymin, z: 0 }, splitNormal: { x: 0, y: 1, z: 0 } };
}

function rotateOneSideOfSolid(
  kernel: import("occt-wasm").OcctKernel,
  solid: ShapeHandle,
  faceHandle: ShapeHandle,
  face: DirectFaceSelection,
  angleDeg: number,
): ShapeHandle | null {
  if (angleDeg === 0) return solid;
  const axis = faceRotationAxis(kernel, faceHandle, face);
  try {
    const uv = kernel.uvBounds(faceHandle);
    const normal = kernel.surfaceNormal(faceHandle, (uv.uMin + uv.uMax) / 2, (uv.vMin + uv.vMax) / 2);
    const component = face.axis === "x" ? normal.x : face.axis === "y" ? normal.y : normal.z;
    const alongPull = normal.x * axis.splitNormal.x + normal.y * axis.splitNormal.y + normal.z * axis.splitNormal.z;
    const alongAxis = face.axis === "x" ? normal.z : normal.x;
    const length = Math.hypot(normal.x, normal.y, normal.z);
    if (!Number.isFinite(length) || length < 1e-8 || component * face.side <= 1e-8
      || Math.abs(alongAxis) > length * 1e-6) return null;
    const currentAngle = Math.atan2(-alongPull, Math.abs(component));
    const targetAngle = currentAngle + angleDeg * Math.PI / 180;
    if (Math.abs(targetAngle) < 1e-8 || Math.abs(targetAngle) >= Math.PI / 2 - 1e-6) return null;
    // OCCT draft uses the absolute draft angle, while the UI specifies an increment.
    const drafted = kernel.draft(
      solid,
      faceHandle,
      -targetAngle,
      axis.splitNormal,
      { origin: axis.point, normal: axis.splitNormal },
    );
    const validated = validateSingleSolid(kernel, drafted);
    return validated.ok ? validated.solid : null;
  } catch (error) {
    if (error instanceof OcctError && error.code === OcctErrorCode.ConstructionFailed) return null;
    throw error;
  }
}

function rotatedBoxVertices(width: number, depth: number, height: number, face: DirectFaceSelection, angleDeg: number): Point3[] {
  const angle = angleDeg * Math.PI / 180;
  const tan = Math.tan(angle);
  if (face.axis === "x") {
    const selectedX = face.side * width / 2;
    const oppositeX = -face.side * width / 2;
    const selectedTopX = selectedX + face.side * height * tan;
    const zMinus = -depth / 2;
    const zPlus = depth / 2;
    return [
      { x: oppositeX, y: 0, z: zMinus }, { x: selectedX, y: 0, z: zMinus },
      { x: selectedTopX, y: height, z: zMinus }, { x: oppositeX, y: height, z: zMinus },
      { x: oppositeX, y: 0, z: zPlus }, { x: selectedX, y: 0, z: zPlus },
      { x: selectedTopX, y: height, z: zPlus }, { x: oppositeX, y: height, z: zPlus },
    ];
  }
  if (face.axis === "z") {
    const selectedZ = face.side * depth / 2;
    const oppositeZ = -face.side * depth / 2;
    const selectedTopZ = selectedZ + face.side * height * tan;
    return [
      { x: -width / 2, y: 0, z: oppositeZ }, { x: width / 2, y: 0, z: oppositeZ },
      { x: width / 2, y: height, z: oppositeZ }, { x: -width / 2, y: height, z: oppositeZ },
      { x: -width / 2, y: 0, z: selectedZ }, { x: width / 2, y: 0, z: selectedZ },
      { x: width / 2, y: height, z: selectedTopZ }, { x: -width / 2, y: height, z: selectedTopZ },
    ];
  }
  const selectedY = face.side > 0 ? height : 0;
  const oppositeY = face.side > 0 ? 0 : height;
  const selectedNearY = selectedY - face.side * depth * tan / 2;
  const selectedFarY = selectedY + face.side * depth * tan / 2;
  return [
    { x: -width / 2, y: selectedNearY, z: -depth / 2 }, { x: width / 2, y: selectedNearY, z: -depth / 2 },
    { x: width / 2, y: selectedFarY, z: depth / 2 }, { x: -width / 2, y: selectedFarY, z: depth / 2 },
    { x: -width / 2, y: oppositeY, z: -depth / 2 }, { x: width / 2, y: oppositeY, z: -depth / 2 },
    { x: width / 2, y: oppositeY, z: depth / 2 }, { x: -width / 2, y: oppositeY, z: depth / 2 },
  ];
}

export async function rotateImportedPlanarFace(
  shape: WorkplaneShape,
  face: DirectFaceSelection,
  angleDeg: number,
): Promise<DirectModelingResult> {
  if (
    shape.id !== face.shapeId
    || shape.locked
    || shape.groupedShapes?.length
    || shape.groupOperation
    || shape.parametricSource
    || shape.mirrorX
    || shape.mirrorY
    || shape.mirrorZ
    || !Number.isFinite(angleDeg)
    || Math.abs(angleDeg) > 45
  ) {
    return { ok: false, reason: "Direct face rotation requires an unmodified, axis-aligned box solid." };
  }

  const imported = shape.kind === "mesh" && Boolean(shape.importedMesh?.brepStep);
  const storedBrep = shape.kind === "box" && Boolean(shape.cadBrep);
  if (shape.kind !== "box" && !imported) {
    return { ok: false, reason: "Direct face rotation is limited to simple box solids." };
  }
  if (shape.kind === "box" && !storedBrep && (shape.importedMesh || shape.hole)) {
    return { ok: false, reason: "Direct face rotation is limited to unmodified box primitives." };
  }
  if ((imported || storedBrep) && !hasUnscaledBrep(shape)) {
    return { ok: false, reason: "Direct face rotation requires an unscaled B-Rep solid." };
  }
  if (angleDeg === 0) return { ok: true, shape };

  await loadBrepWithOcct();
  const kernel = occtKernel();
  if (!kernel) throw new Error("The OpenCascade kernel did not finish loading.");
  const mark = kernel.checkpoint();
  try {
    if (imported || storedBrep) {
      const body = imported
        ? kernel.importStep(shape.importedMesh!.brepStep!)
        : fromBrepSafe(kernel, shape.cadBrep!);
      const original = validateSingleSolid(kernel, body);
      if (!original.ok) return original;
      const topologyError = validateHexahedronTopology(kernel, original.solid);
      if (topologyError || kernel.getSubShapes(original.solid, "edge").some((edge) => kernel.curveType(edge) !== "line")) {
        return { ok: false, reason: "Direct face rotation requires a six-plane solid with straight edges." };
      }
      const candidate = directFaceCandidate(kernel, original.solid, face);
      if (!candidate) return { ok: false, reason: "Could not uniquely identify the selected planar face." };
      const boolRotated = rotateOneSideOfSolid(kernel, original.solid, candidate, face, angleDeg);
      if (!boolRotated) return { ok: false, reason: "The repeated face rotation could not produce a valid solid." };
      const validated = validateSingleSolid(kernel, boolRotated);
      if (!validated.ok) return validated;
      const resultTopologyError = validateHexahedronTopology(kernel, validated.solid);
      if (resultTopologyError) return resultTopologyError;

      const bounds = kernel.getBoundingBox(validated.solid, false);
      const centerX = (bounds.xmin + bounds.xmax) / 2;
      const centerZ = (bounds.zmin + bounds.zmax) / 2;
      const normalized = kernel.translate(validated.solid, -centerX, -bounds.ymin, -centerZ);
      const normalizedValidation = validateSingleSolid(kernel, normalized);
      if (!normalizedValidation.ok) return normalizedValidation;
      const resultMesh = kernel.tessellate(normalizedValidation.solid);
      const positions: number[] = [];
      const normals: number[] = [];
      for (const index of resultMesh.indices) {
        const offset = index * 3;
        positions.push(resultMesh.positions[offset], resultMesh.positions[offset + 1], resultMesh.positions[offset + 2]);
        normals.push(resultMesh.normals[offset], resultMesh.normals[offset + 1], resultMesh.normals[offset + 2]);
      }
      const resultWidth = bounds.xmax - bounds.xmin;
      const resultDepth = bounds.zmax - bounds.zmin;
      const resultHeight = bounds.ymax - bounds.ymin;
      if (![resultWidth, resultDepth, resultHeight].every((value) => Number.isFinite(value) && value >= 0.01)) {
        return { ok: false, reason: "The repeated rotation would make the solid too small." };
      }
      const worldShift = rotateLocalShiftToWorld(shape, { x: centerX, y: bounds.ymin, z: centerZ });
      if (storedBrep) {
        const nextX = shape.x + worldShift.x;
        const nextZ = shape.z + worldShift.z;
        const nextElevation = (shape.elevation ?? 0) + worldShift.y;
        return {
          ok: true,
          shape: {
            ...shape,
            x: nextX,
            z: nextZ,
            elevation: nextElevation,
            width: resultWidth,
            depth: resultDepth,
            height: resultHeight,
            size: Math.max(resultWidth, resultDepth),
            cadBrep: kernel.toBREP(normalizedValidation.solid),
            cadBrepFrame: { x: nextX, z: nextZ, elevation: nextElevation, width: resultWidth, depth: resultDepth, height: resultHeight },
            cadPrimitiveFrame: undefined,
          },
        };
      }
      const mesh = shape.importedMesh!;
      return {
        ok: true,
        shape: {
          ...shape,
          x: shape.x + worldShift.x,
          z: shape.z + worldShift.z,
          elevation: (shape.elevation ?? 0) + worldShift.y,
          width: resultWidth,
          depth: resultDepth,
          height: resultHeight,
          size: Math.max(resultWidth, resultDepth),
          importedMesh: {
            ...mesh,
            sourceFormat: mesh.sourceFormat ?? "step",
            positions,
            normals,
            baseWidth: resultWidth,
            baseDepth: resultDepth,
            baseHeight: resultHeight,
            triangleCount: resultMesh.triangleCount,
            partTriangleCounts: undefined,
            storageResourceId: undefined,
            assetId: undefined,
            brepStep: kernel.exportStep(normalizedValidation.solid),
          },
        },
      };
    }

    const width = shape.width;
    const depth = shape.depth;
    const height = shape.height;
    const vertices = rotatedBoxVertices(width, depth, height, face, angleDeg);
    const quads = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [3, 7, 6, 2], [0, 4, 7, 3], [1, 2, 6, 5]];
    const orientedQuads = face.side < 0 ? quads.map((quad) => [quad[0], quad[3], quad[2], quad[1]]) : quads;
    const faces = validateAndBuildPlanarFaces(kernel, vertices, orientedQuads);
    if (!faces) return { ok: false, reason: "The rotated face would produce a non-planar or degenerate box." };
    const rotated = kernel.buildSolidFromFaces(faces, 1e-6);
    const validated = validateSingleSolid(kernel, rotated);
    if (!validated.ok) return validated;
    const topologyError = validateHexahedronTopology(kernel, validated.solid);
    if (topologyError) return topologyError;

    const bounds = kernel.getBoundingBox(validated.solid, false);
    const centerX = (bounds.xmin + bounds.xmax) / 2;
    const centerZ = (bounds.zmin + bounds.zmax) / 2;
    const normalized = kernel.translate(validated.solid, -centerX, -bounds.ymin, -centerZ);
    const normalizedValidation = validateSingleSolid(kernel, normalized);
    if (!normalizedValidation.ok) return normalizedValidation;

    const resultMesh = kernel.tessellate(normalizedValidation.solid);
    const positions: number[] = [];
    const normals: number[] = [];
    for (const index of resultMesh.indices) {
      const offset = index * 3;
      positions.push(resultMesh.positions[offset], resultMesh.positions[offset + 1], resultMesh.positions[offset + 2]);
      normals.push(resultMesh.normals[offset], resultMesh.normals[offset + 1], resultMesh.normals[offset + 2]);
    }
    const resultWidth = bounds.xmax - bounds.xmin;
    const resultDepth = bounds.zmax - bounds.zmin;
    const resultHeight = bounds.ymax - bounds.ymin;
    if (![resultWidth, resultDepth, resultHeight].every((value) => Number.isFinite(value) && value >= 0.01)) {
      return { ok: false, reason: "The rotated face would make the solid too small." };
    }

    if (imported) {
      const step = kernel.exportStep(normalizedValidation.solid);
      const mesh = shape.importedMesh!;
      const worldShift = rotateLocalShiftToWorld(shape, { x: centerX, y: bounds.ymin, z: centerZ });
      return {
        ok: true,
        shape: {
          ...shape,
          x: shape.x + worldShift.x,
          z: shape.z + worldShift.z,
          elevation: (shape.elevation ?? 0) + worldShift.y,
          width: resultWidth,
          depth: resultDepth,
          height: resultHeight,
          size: Math.max(resultWidth, resultDepth),
          importedMesh: {
            ...mesh,
            sourceFormat: mesh.sourceFormat ?? "step",
            positions,
            normals,
            baseWidth: resultWidth,
            baseDepth: resultDepth,
            baseHeight: resultHeight,
            triangleCount: resultMesh.triangleCount,
            partTriangleCounts: undefined,
            storageResourceId: undefined,
            assetId: undefined,
            brepStep: step,
          },
        },
      };
    }

    const brep = kernel.toBREP(normalizedValidation.solid);
    const worldShift = rotateLocalShiftToWorld(shape, { x: centerX, y: bounds.ymin, z: centerZ });
    const resultShape: WorkplaneShape = {
      ...shape,
      x: shape.x + worldShift.x,
      z: shape.z + worldShift.z,
      elevation: (shape.elevation ?? 0) + worldShift.y,
      width: resultWidth,
      depth: resultDepth,
      height: resultHeight,
      size: Math.max(resultWidth, resultDepth),
      cadBrep: brep,
      cadBrepFrame: {
        x: shape.x + worldShift.x,
        z: shape.z + worldShift.z,
        elevation: (shape.elevation ?? 0) + worldShift.y,
        width: resultWidth,
        depth: resultDepth,
        height: resultHeight,
      },
      cadPrimitiveFrame: undefined,
    };
    return { ok: true, shape: resultShape };
  } catch (error) {
    if (isKernelMemoryFault(error)) dropOcctKernel();
    throw error;
  } finally {
    if (occtKernel() === kernel) {
      try { kernel.releaseSince(mark); } catch (error) { if (isKernelMemoryFault(error)) dropOcctKernel(); }
    }
  }
}

export async function extendImportedPlanarFace(
  shape: WorkplaneShape,
  face: DirectFaceSelection,
  distance: number,
): Promise<DirectModelingResult> {
  const imported = shape.kind === "mesh" && Boolean(shape.importedMesh?.brepStep);
  const storedBrep = shape.kind === "box" && Boolean(shape.cadBrep);
  if (shape.id !== face.shapeId
    || shape.locked
    || shape.groupedShapes?.length
    || shape.groupOperation
    || shape.parametricSource
    || shape.mirrorX
    || shape.mirrorY
    || shape.mirrorZ
    || (!imported && !storedBrep)
    || !hasUnscaledBrep(shape)
    || !face.pointLocal
    || !face.normalLocal
    || !Number.isFinite(distance)
    || distance === 0) {
    return { ok: false, reason: "Face extension requires an unchanged supported B-Rep solid." };
  }

  await loadBrepWithOcct();
  const kernel = occtKernel();
  if (!kernel) throw new Error("The OpenCascade kernel did not finish loading.");
  const mark = kernel.checkpoint();
  try {
    const body = imported
      ? kernel.importStep(shape.importedMesh!.brepStep!)
      : fromBrepSafe(kernel, shape.cadBrep!);
    const original = validateSingleSolid(kernel, body);
    if (!original.ok) return original;
    const candidate = directFaceCandidate(kernel, original.solid, face);
    if (!candidate) return { ok: false, reason: "Could not uniquely identify the selected planar face." };
    const extended = kernel.stretchFace(original.solid, candidate, distance);
    const validated = validateSingleSolid(kernel, extended);
    if (!validated.ok) return validated;
    if (imported) return stepShapeFromSolid(kernel, shape, validated.solid);

    const bounds = kernel.getBoundingBox(validated.solid, false);
    const centerX = (bounds.xmin + bounds.xmax) / 2;
    const centerZ = (bounds.zmin + bounds.zmax) / 2;
    const normalized = kernel.translate(validated.solid, -centerX, -bounds.ymin, -centerZ);
    const normalizedValidation = validateSingleSolid(kernel, normalized);
    if (!normalizedValidation.ok) return normalizedValidation;

    const width = bounds.xmax - bounds.xmin;
    const depth = bounds.zmax - bounds.zmin;
    const height = bounds.ymax - bounds.ymin;
    if (![width, depth, height].every((value) => Number.isFinite(value) && value >= 0.01)) {
      return { ok: false, reason: "The face extension would make the solid invalid." };
    }
    const resultMesh = kernel.tessellate(normalizedValidation.solid);
    const positions: number[] = [];
    const normals: number[] = [];
    for (const index of resultMesh.indices) {
      const offset = index * 3;
      positions.push(resultMesh.positions[offset], resultMesh.positions[offset + 1], resultMesh.positions[offset + 2]);
      normals.push(resultMesh.normals[offset], resultMesh.normals[offset + 1], resultMesh.normals[offset + 2]);
    }
    const worldShift = rotateLocalShiftToWorld(shape, { x: centerX, y: bounds.ymin, z: centerZ });
    if (storedBrep) {
      const x = shape.x + worldShift.x;
      const z = shape.z + worldShift.z;
      const elevation = (shape.elevation ?? 0) + worldShift.y;
      return {
        ok: true,
        shape: {
          ...shape,
          x, z, elevation,
          width, depth, height,
          size: Math.max(width, depth),
          cadBrep: kernel.toBREP(normalizedValidation.solid),
          cadBrepFrame: { x, z, elevation, width, depth, height },
          cadPrimitiveFrame: undefined,
        },
      };
    }
    return { ok: false, reason: "Face extension requires an unchanged supported B-Rep solid." };
  } catch (error) {
    if (isKernelMemoryFault(error)) dropOcctKernel();
    throw error;
  } finally {
    if (occtKernel() === kernel) {
      try { kernel.releaseSince(mark); } catch (error) { if (isKernelMemoryFault(error)) dropOcctKernel(); }
    }
  }
}

export async function moveImportedPlanarFace(
  shape: WorkplaneShape,
  face: DirectFaceSelection,
  distance: number,
): Promise<DirectModelingResult> {
  const mesh = shape.importedMesh;
  const supportsStoredBrep = shape.kind === "box" && Boolean(shape.cadBrep);
  if (
    shape.id !== face.shapeId
    || (!supportsStoredBrep && (shape.kind !== "mesh" || !mesh?.brepStep))
    || shape.locked
    || shape.groupedShapes?.length
    || shape.groupOperation
    || shape.cadPrimitiveFrame
    || shape.parametricSource
    || shape.edgeTreatments?.length
    || shape.edgeTreatmentHistory?.length
    || shape.mirrorX
    || shape.mirrorY
    || shape.mirrorZ
    || !hasUnscaledBrep(shape)
    || !face.pointLocal
    || !face.normalLocal
    || !Number.isFinite(distance)
    || distance === 0
  ) {
    return { ok: false, reason: "Direct face movement requires an unscaled, axis-aligned STEP solid." };
  }

  await loadBrepWithOcct();
  const kernel = occtKernel();
  if (!kernel) throw new Error("The OpenCascade kernel did not finish loading.");
  const mark = kernel.checkpoint();
  try {
    const body = supportsStoredBrep
      ? fromBrepSafe(kernel, shape.cadBrep!)
      : kernel.importStep(mesh!.brepStep!);
    const original = validateSingleSolid(kernel, body);
    if (!original.ok) return original;

    const point = { x: face.pointLocal[0], y: face.pointLocal[1], z: face.pointLocal[2] };
    const expectedNormal = face.normalLocal;
    const candidates = kernel.getSubShapes(original.solid, "face").filter((candidate) => {
      if (kernel.surfaceType(candidate) !== "plane") return false;
      const { u, v } = kernel.uvFromPoint(candidate, point);
      if (kernel.classifyPointOnFace(candidate, u, v) === "out") return false;
      const projected = kernel.projectPointOnFace(candidate, point);
      const separation = Math.hypot(projected.x - point.x, projected.y - point.y, projected.z - point.z);
      if (separation > 0.02) return false;
      const normal = kernel.surfaceNormal(candidate, u, v);
      const length = Math.hypot(normal.x, normal.y, normal.z) * Math.hypot(...expectedNormal);
      const dot = (normal.x * expectedNormal[0] + normal.y * expectedNormal[1] + normal.z * expectedNormal[2]) / length;
      return dot > 0.999;
    });
    if (candidates.length !== 1) return { ok: false, reason: "Could not uniquely identify the selected planar B-Rep face." };

    const moved = kernel.offsetFaces(original.solid, candidates[0], distance, 1e-6);
    const validated = validateSingleSolid(kernel, moved);
    if (!validated.ok) return validated;

    const bounds = kernel.getBoundingBox(validated.solid, false);
    const centerX = (bounds.xmin + bounds.xmax) / 2;
    const centerZ = (bounds.zmin + bounds.zmax) / 2;
    const normalized = kernel.translate(validated.solid, -centerX, -bounds.ymin, -centerZ);
    const normalizedValidation = validateSingleSolid(kernel, normalized);
    if (!normalizedValidation.ok) return normalizedValidation;

    const resultMesh = kernel.tessellate(normalizedValidation.solid);
    if (resultMesh.indices.length < 3) return { ok: false, reason: "The moved face produced no displayable solid." };
    const positions: number[] = [];
    const normals: number[] = [];
    for (const index of resultMesh.indices) {
      const offset = index * 3;
      positions.push(resultMesh.positions[offset], resultMesh.positions[offset + 1], resultMesh.positions[offset + 2]);
      normals.push(resultMesh.normals[offset], resultMesh.normals[offset + 1], resultMesh.normals[offset + 2]);
    }
    const width = bounds.xmax - bounds.xmin;
    const depth = bounds.zmax - bounds.zmin;
    const height = bounds.ymax - bounds.ymin;
    if (![width, depth, height].every((dimension) => Number.isFinite(dimension) && dimension >= 0.01)) {
      return { ok: false, reason: "The moved face would make the solid too small." };
    }
    const worldShift = rotateLocalShiftToWorld(shape, { x: centerX, y: bounds.ymin, z: centerZ });
    if (supportsStoredBrep) {
      const nextX = shape.x + worldShift.x;
      const nextZ = shape.z + worldShift.z;
      const nextElevation = (shape.elevation ?? 0) + worldShift.y;
      return {
        ok: true,
        shape: {
          ...shape,
          x: nextX,
          z: nextZ,
          elevation: nextElevation,
          width,
          depth,
          height,
          size: Math.max(width, depth),
          cadBrep: kernel.toBREP(normalizedValidation.solid),
          cadBrepFrame: {
            x: nextX,
            z: nextZ,
            elevation: nextElevation,
            width,
            depth,
            height,
          },
          cadPrimitiveFrame: undefined,
        },
      };
    }
    if (!mesh) return { ok: false, reason: "Direct face movement requires imported mesh geometry." };
    const step = kernel.exportStep(normalizedValidation.solid);
    return {
      ok: true,
      shape: {
        ...shape,
        x: shape.x + worldShift.x,
        z: shape.z + worldShift.z,
        elevation: (shape.elevation ?? 0) + worldShift.y,
        width,
        depth,
        height,
        size: Math.max(width, depth),
        importedMesh: {
          ...mesh,
          sourceFormat: mesh.sourceFormat ?? "step",
          positions,
          normals,
          baseWidth: width,
          baseDepth: depth,
          baseHeight: height,
          triangleCount: resultMesh.triangleCount,
          partTriangleCounts: undefined,
          storageResourceId: undefined,
          assetId: undefined,
          brepStep: step,
        },
      },
    };
  } catch (error) {
    if (isKernelMemoryFault(error)) dropOcctKernel();
    throw error;
  } finally {
    if (occtKernel() === kernel) {
      try {
        kernel.releaseSince(mark);
      } catch (error) {
        if (isKernelMemoryFault(error)) dropOcctKernel();
      }
    }
  }
}
