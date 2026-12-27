import type { OcctKernel, ShapeHandle } from "occt-wasm";

export type SolidValidation =
  | { ok: true; solid: ShapeHandle; volume: number }
  | { ok: false; reason: string };

export function validateSingleSolid(kernel: OcctKernel, shape: ShapeHandle): SolidValidation {
  const solids = kernel.getSubShapes(shape, "solid");
  if (solids.length !== 1) return { ok: false, reason: "The result is not one solid." };
  const solid = solids[0];
  if (!kernel.isValid(solid)) return { ok: false, reason: "The result is not a valid solid." };
  const volume = kernel.getVolume(solid);
  if (!Number.isFinite(volume) || volume <= 0) return { ok: false, reason: "The result has no positive volume." };
  return { ok: true, solid, volume };
}
