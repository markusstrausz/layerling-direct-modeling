import { beforeAll, expect, it, vi } from "vitest";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join, resolve } from "node:path";
import type { WorkplaneShape } from "@/types/layerling";
import { faceSketchThroughCut } from "@/lib/faceSketchThroughCut";
import { faceSketchThroughPlacement } from "@/lib/faceSketchThroughPlacement";
import { placementWorkplaneFromSurface } from "@/lib/placementWorkplaneFrame";
import { placeSketchShape } from "@/lib/sketchPlacement";
import { worldAabb } from "@/lib/stepExport";
import { editorHistoryEntry, historyStateAt } from "@/lib/editorHistory";
import { exportLylProject, importLylProject } from "@/lib/lylProject";
import { DEFAULT_SNAP_GRID, DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import { exportShapesToStep } from "@/lib/stepExport";

(globalThis as unknown as { window: unknown }).window = { location: { href: pathToFileURL(resolve("apps/web/public") + "/").href } };
vi.mock("@/lib/brepKernel", async () => {
  const brep = await import("brepjs");
  const { OcctKernel } = await import("occt-wasm");
  const wasm = join(dirname(fileURLToPath(import.meta.resolve("occt-wasm"))), "occt-wasm.wasm");
  let ready: Promise<typeof brep> | null = null;
  let raw: Awaited<ReturnType<typeof OcctKernel.init>> | null = null;
  return {
    occtKernel: () => raw,
    loadBrepWithOcct: () => (ready ??= (async () => {
      raw = await OcctKernel.init({ wasm });
      brep.registerKernel("occt-wasm", brep.OcctWasmAdapter.fromKernel(raw));
      return brep;
    })()),
  };
});

const box: WorkplaneShape = {
  id: "body", name: "Box", kind: "box", color: "#888888", x: 0, z: 0,
  elevation: 0, size: 20, width: 20, depth: 20, height: 20, rotation: 0,
};
let kernel: NonNullable<ReturnType<typeof import("@/lib/brepKernel").occtKernel>>;
beforeAll(async () => {
  const brep = await import("@/lib/brepKernel");
  await brep.loadBrepWithOcct();
  kernel = brep.occtKernel()!;
});

it("cuts a valid through-hole as a stored STEP solid", async () => {
  const cutter = { ...box, id: "cutter", width: 4, depth: 4, height: 30, elevation: -5 };
  const result = await faceSketchThroughCut(box, cutter);
  const solid = kernel.importStep(result.importedMesh!.brepStep!);
  expect(kernel.isValid(solid)).toBe(true);
  expect(kernel.getVolume(solid)).toBeCloseTo(7680, 3);
  expect(result.id).toBe(box.id);
  const history = [editorHistoryEntry([box], []), editorHistoryEntry([result], [])];
  const data = await exportLylProject({
    projectId: "through-cut-test", projectName: "Through cut",
    createdAt: 1_700_000_000_000, modifiedAt: 1_700_000_000_000,
    shapes: [result], history, historyIndex: 1, assets: [],
    workspace: DEFAULT_WORKPLANE_WORKSPACE, snapGrid: DEFAULT_SNAP_GRID, placementElevation: 0,
  });
  const restored = await importLylProject(data);
  expect(historyStateAt(restored.history, 0)?.shapes[0].kind).toBe("box");
  expect(historyStateAt(restored.history, 1)?.shapes[0].importedMesh?.brepStep).toBe(result.importedMesh!.brepStep);
  const step = await exportShapesToStep(restored.shapes);
  expect(step.skipped).toEqual([]);
  expect(kernel.getVolume(kernel.importStep(await step.blob.text()))).toBeCloseTo(7680, 3);
});

it("refuses a cutter outside the body", async () => {
  await expect(faceSketchThroughCut(box, { ...box, id: "cutter", x: 100 })).rejects.toThrow();
});

it("keeps a translated body's world position", async () => {
  const body = { ...box, x: 30, z: 40, elevation: 5 };
  const cutter = { ...box, id: "cutter", x: 30, z: 40, width: 4, depth: 4, height: 30, elevation: 0 };
  const result = await faceSketchThroughCut(body, cutter);
  expect(result.x).toBeCloseTo(30, 4);
  expect(result.z).toBeCloseTo(40, 4);
  expect(result.elevation).toBeCloseTo(5, 4);
  const exported = await exportShapesToStep([result]);
  const bounds = kernel.getBoundingBox(kernel.importStep(await exported.blob.text()), true);
  expect(bounds.xmin).toBeCloseTo(20, 3);
  expect(bounds.xmax).toBeCloseTo(40, 3);
  expect(bounds.ymin).toBeCloseTo(-50, 3);
  expect(bounds.ymax).toBeCloseTo(-30, 3);
  expect(bounds.zmin).toBeCloseTo(5, 3);
  expect(bounds.zmax).toBeCloseTo(25, 3);
});

it("keeps the correct world position when the cut changes the bounding box", async () => {
  const body = { ...box, x: 30, z: 40, elevation: 5 };
  const cutter = { ...box, id: "cutter", x: 39, z: 40, width: 4, depth: 30, height: 30, elevation: 0 };
  const result = await faceSketchThroughCut(body, cutter);
  expect(result.x).toBeCloseTo(28.5, 4);
  expect(result.z).toBeCloseTo(40, 4);
  expect(result.elevation).toBeCloseTo(5, 4);
  expect(result.width).toBeCloseTo(17, 4);
});

it("cuts through a rotated side face along its normal", async () => {
  const body = { ...box, rotation: 45 };
  const c = Math.SQRT1_2;
  const face = placementWorkplaneFromSurface(
    { x: 10 * c, y: 10, z: -10 * c },
    { x: c, y: 0, z: -c },
    { x: c, y: 0, z: c },
  );
  const placement = faceSketchThroughPlacement(face, worldAabb(body));
  const cutter = placeSketchShape({ ...box, id: "cutter", width: 4, depth: 4, height: placement.height }, placement.workplane);
  const result = await faceSketchThroughCut(body, cutter);
  const solid = kernel.importStep(result.importedMesh!.brepStep!);
  expect(kernel.isValid(solid)).toBe(true);
  expect(kernel.getVolume(solid)).toBeCloseTo(7680, 3);
});
