import type { WorkplaneShape } from "@/types/layerling";

export type DirectFaceAxis = "x" | "y" | "z";

export type DirectFaceSelection = {
  shapeId: string;
  axis: DirectFaceAxis;
  side: -1 | 1;
  pointLocal?: [number, number, number];
  normalLocal?: [number, number, number];
  normalWorld?: [number, number, number];
};

export type DirectModelingResult =
  | { ok: true; shape: WorkplaneShape }
  | { ok: false; reason: string };

export function directFaceAxis(normal: { x: number; y: number; z: number }): { axis: DirectFaceAxis; side: -1 | 1 } | null {
  const components = [
    { axis: "x" as const, value: normal.x },
    { axis: "y" as const, value: normal.y },
    { axis: "z" as const, value: normal.z },
  ];
  const largest = components.reduce((a, b) => Math.abs(a.value) >= Math.abs(b.value) ? a : b);
  if (Math.abs(largest.value) < 0.999) return null;
  return { axis: largest.axis, side: largest.value < 0 ? -1 : 1 };
}

export function dominantFaceAxis(normal: { x: number; y: number; z: number }): { axis: DirectFaceAxis; side: -1 | 1 } | null {
  const magnitude = Math.hypot(normal.x, normal.y, normal.z);
  if (!Number.isFinite(magnitude) || magnitude < 1e-6) return null;
  const components = [
    { axis: "x" as const, value: normal.x },
    { axis: "y" as const, value: normal.y },
    { axis: "z" as const, value: normal.z },
  ];
  const largest = components.reduce((a, b) => Math.abs(a.value) >= Math.abs(b.value) ? a : b);
  return { axis: largest.axis, side: largest.value < 0 ? -1 : 1 };
}

export function movePlanarBoxFace(shape: WorkplaneShape, face: DirectFaceSelection, distance: number): DirectModelingResult {
  if (shape.id !== face.shapeId) return { ok: false, reason: "The selected face no longer belongs to this object." };
  if (shape.kind !== "box" || shape.hole || shape.locked || shape.groupedShapes?.length || shape.groupOperation || shape.cadBrep || shape.cadPrimitiveFrame || shape.importedMesh || shape.edgeTreatments?.length || shape.edgeTreatmentHistory?.length || shape.parametricSource) {
    return { ok: false, reason: "Direct face movement currently supports only unmodified box primitives." };
  }
  if (shape.rotation !== 0 || (shape.rotationX ?? 0) !== 0 || (shape.rotationZ ?? 0) !== 0) {
    return { ok: false, reason: "Direct face movement currently supports axis-aligned boxes only." };
  }
  if (!Number.isFinite(distance) || distance === 0) {
    return { ok: false, reason: "Enter a finite, non-zero distance." };
  }

  const dimension = face.axis === "x" ? "width" : face.axis === "y" ? "height" : "depth";
  const current = shape[dimension];
  const nextDimension = current + distance;
  if (!Number.isFinite(current) || nextDimension < 0.01) {
    return { ok: false, reason: "The move would make the box dimension too small." };
  }

  const offset = distance * face.side / 2;
  const moved = {
    ...shape,
    [dimension]: nextDimension,
    size: Math.max(face.axis === "x" ? nextDimension : shape.width, face.axis === "z" ? nextDimension : shape.depth),
  };
  if (face.axis === "x") moved.x += offset;
  else if (face.axis === "z") moved.z += offset;
  else if (face.side < 0) moved.elevation = (shape.elevation ?? 0) - distance;
  return { ok: true, shape: moved };
}
