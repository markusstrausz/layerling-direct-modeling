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
  | { ok: true; shape: WorkplaneShape; sourceCylinder?: DirectFeatureCylinder; sourceFeatureSize?: number }
  | { ok: false; reason: string };

export type DirectFeatureCylinder = {
  radius: number;
  origin: [number, number, number];
  axis: [number, number, number];
};

export function isDirectFeatureCylinderHit(
  cylinder: DirectFeatureCylinder,
  point: readonly number[],
  normal: readonly number[],
  selectedPoint: readonly number[],
  selectedNormal: readonly number[],
): boolean {
  const [ax, ay, az] = cylinder.axis;
  const axisLength = Math.hypot(ax, ay, az);
  const normalLength = Math.hypot(...normal);
  const selectedLength = Math.hypot(...selectedNormal);
  if (!Number.isFinite(axisLength) || axisLength < 1e-8 || normalLength < 1e-8 || selectedLength < 1e-8) return false;
  const unit = [ax / axisLength, ay / axisLength, az / axisLength];
  const p = point.map((value, i) => value - cylinder.origin[i]);
  const projection = p[0] * unit[0] + p[1] * unit[1] + p[2] * unit[2];
  const radial = p.map((value, i) => value - projection * unit[i]);
  const distance = Math.hypot(...radial);
  const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const selectedOffset = selectedPoint.map((value, i) => value - cylinder.origin[i]);
  const orientation = dot(selectedNormal, selectedOffset) * dot(normal, radial);
  return Number.isFinite(distance) && distance > 1e-8
    && Math.abs(distance - cylinder.radius) <= Math.max(0.03, cylinder.radius * 0.01)
    && Math.abs(dot(normal, radial)) / (normalLength * distance) > 0.98
    && orientation > 0;
}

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

export function directPickFaceAxis(localNormal: { x: number; y: number; z: number }, hasBrep: boolean) {
  return directFaceAxis(localNormal) ?? (hasBrep ? dominantFaceAxis(localNormal) : null);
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
