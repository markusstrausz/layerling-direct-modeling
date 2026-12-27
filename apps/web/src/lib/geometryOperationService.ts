import { dropOcctKernel, loadBrepWithOcct, occtKernel } from "@/lib/brepKernel";
import { isKernelMemoryFault } from "@/lib/kernelFault";
import { validateSingleSolid } from "@/lib/geometryValidationService";
import { fromBrepSafe } from "@/lib/cadBrepSafety";
import type { DirectFaceSelection, DirectModelingResult } from "@/lib/directModeling";
import type { WorkplaneShape } from "@/types/layerling";
import type { ShapeHandle } from "occt-wasm";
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
    if (kernel.shapeOrientation(candidate) === "reversed") {
      normal.x *= -1;
      normal.y *= -1;
      normal.z *= -1;
    }
    const length = Math.hypot(normal.x, normal.y, normal.z);
    if (length < 1e-8) return false;
    return (normal.x * face.normalLocal![0] + normal.y * face.normalLocal![1] + normal.z * face.normalLocal![2]) / length > 0.999;
  });
  if (matches.length === 1) return matches[0];
  const normalMatches = kernel.getSubShapes(solid, "face").filter((candidate) => {
    if (kernel.surfaceType(candidate) !== "plane") return false;
    const uv = kernel.uvBounds(candidate);
    const normal = kernel.surfaceNormal(candidate, (uv.uMin + uv.uMax) / 2, (uv.vMin + uv.vMax) / 2);
    if (kernel.shapeOrientation(candidate) === "reversed") {
      normal.x *= -1;
      normal.y *= -1;
      normal.z *= -1;
    }
    const length = Math.hypot(normal.x, normal.y, normal.z);
    if (length < 1e-8) return false;
    return (normal.x * face.normalLocal![0] + normal.y * face.normalLocal![1] + normal.z * face.normalLocal![2]) / length > 0.999;
  });
  if (normalMatches.length === 1) return normalMatches[0];
  const axisMatches = kernel.getSubShapes(solid, "face").filter((candidate) => {
    if (kernel.surfaceType(candidate) !== "plane") return false;
    const uv = kernel.uvBounds(candidate);
    const normal = kernel.surfaceNormal(candidate, (uv.uMin + uv.uMax) / 2, (uv.vMin + uv.vMax) / 2);
    if (kernel.shapeOrientation(candidate) === "reversed") {
      normal.x *= -1;
      normal.y *= -1;
      normal.z *= -1;
    }
    const length = Math.hypot(normal.x, normal.y, normal.z);
    if (length < 1e-8) return false;
    const component = face.axis === "x" ? normal.x : face.axis === "y" ? normal.y : normal.z;
    return Math.abs(component) / length > 0.98 && component * face.side > 0;
  });
  return axisMatches.length === 1 ? axisMatches[0] : null;
}

function faceRotationAxis(
  kernel: import("occt-wasm").OcctKernel,
  faceHandle: ShapeHandle,
  face: DirectFaceSelection,
): { point: { x: number; y: number; z: number }; direction: { x: number; y: number; z: number }; splitNormal: { x: number; y: number; z: number } } | null {
  const directionAxis = face.axis === "x" ? "z" : face.axis === "y" ? "x" : "y";
  const splitNormal = face.axis === "x"
    ? { x: 0, y: 1, z: 0 }
    : face.axis === "y"
      ? { x: 0, y: 0, z: 1 }
      : { x: 1, y: 0, z: 0 };
  for (const edge of kernel.getSubShapes(faceHandle, "edge")) {
    const vertices = kernel.getSubShapes(edge, "vertex");
    if (vertices.length !== 2) continue;
    const a = kernel.vertexPosition(vertices[0]);
    const b = kernel.vertexPosition(vertices[1]);
    const delta = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
    const length = Math.hypot(delta.x, delta.y, delta.z);
    if (length < 1e-6) continue;
    const direction = { x: delta.x / length, y: delta.y / length, z: delta.z / length };
    const dominant = directionAxis === "x"
      ? direction.x
      : directionAxis === "y"
        ? direction.y
        : direction.z;
    if (Math.abs(Math.abs(dominant) - 1) > 1e-5) continue;
    return {
      point: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 },
      direction: directionAxis === "x"
        ? { x: dominant > 0 ? 1 : -1, y: 0, z: 0 }
        : directionAxis === "y"
          ? { x: 0, y: dominant > 0 ? 1 : -1, z: 0 }
          : { x: 0, y: 0, z: dominant > 0 ? 1 : -1 },
      splitNormal,
    };
  }
  return null;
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
  if (!axis) return null;
  try {
    const drafted = kernel.draft(
      solid,
      faceHandle,
      angleDeg * Math.PI / 180,
      axis.splitNormal,
      { origin: axis.point, normal: axis.splitNormal },
    );
    const validated = validateSingleSolid(kernel, drafted);
    return validated.ok ? validated.solid : null;
  } catch {
    return null;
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
  if (imported && (shape.width !== shape.importedMesh?.baseWidth
    || shape.depth !== shape.importedMesh?.baseDepth
    || shape.height !== shape.importedMesh?.baseHeight)) {
    return { ok: false, reason: "Direct face rotation requires an unscaled imported box." };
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
      const candidate = directFaceCandidate(kernel, original.solid, face);
      if (!candidate) return { ok: false, reason: "Could not uniquely identify the selected planar face." };
      const boolRotated = rotateOneSideOfSolid(kernel, original.solid, candidate, face, angleDeg);
      if (!boolRotated) return { ok: false, reason: "The repeated face rotation could not produce a valid solid." };
      const validated = validateSingleSolid(kernel, boolRotated);
      if (!validated.ok) return validated;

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
        x: shape.x + centerX,
        z: shape.z + centerZ,
        elevation: (shape.elevation ?? 0) + bounds.ymin,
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
    const mesh = shape.importedMesh!;
    return {
      ok: true,
      shape: {
        ...shape,
        x: shape.x + worldShift.x,
        z: shape.z + worldShift.z,
        elevation: (shape.elevation ?? 0) + worldShift.y,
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
          triangleCount: resultMesh.triangleCount,
          partTriangleCounts: undefined,
          storageResourceId: undefined,
          assetId: undefined,
          brepStep: kernel.exportStep(normalizedValidation.solid),
        },
      },
    };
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
    || (mesh && (Math.abs(shape.width - mesh.baseWidth) > 1e-6
      || Math.abs(shape.depth - mesh.baseDepth) > 1e-6
      || Math.abs(shape.height - mesh.baseHeight) > 1e-6))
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
      if (kernel.shapeOrientation(candidate) === "reversed") {
        normal.x *= -1;
        normal.y *= -1;
        normal.z *= -1;
      }
      const length = Math.hypot(normal.x, normal.y, normal.z);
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
