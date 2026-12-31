import type { PlacementWorkplane } from "@/lib/placementWorkplaneFrame";

export function faceSketchThroughPlacement(
  workplane: PlacementWorkplane,
  bounds: { min: readonly number[]; max: readonly number[] },
) {
  const { origin, normal } = workplane;
  const radius = Math.hypot(
    Math.max(Math.abs(bounds.min[0] - origin.x), Math.abs(bounds.max[0] - origin.x)),
    Math.max(Math.abs(bounds.min[1] - origin.y), Math.abs(bounds.max[1] - origin.y)),
    Math.max(Math.abs(bounds.min[2] - origin.z), Math.abs(bounds.max[2] - origin.z)),
  );
  if (!Number.isFinite(radius)) throw new Error("The body's bounds are invalid.");
  const height = radius + 2;
  return {
    height,
    workplane: {
      ...workplane,
      origin: {
        x: origin.x - normal.x * (height - 1),
        y: origin.y - normal.y * (height - 1),
        z: origin.z - normal.z * (height - 1),
      },
    },
  };
}
