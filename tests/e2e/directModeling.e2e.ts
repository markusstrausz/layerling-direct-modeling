import { beforeAll, describe, expect, it, vi } from "vitest";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join, resolve } from "node:path";
import type { WorkplaneShape } from "@/types/layerling";
import { movePlanarBoxFace } from "@/lib/directModeling";
import { moveImportedPlanarFace, rotateImportedPlanarFace, extendImportedPlanarFace } from "@/lib/geometryOperationService";
import { DEFAULT_SNAP_GRID, DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import { editorHistoryEntry, historyStateAt } from "@/lib/editorHistory";
import { exportLylProject, importLylProject } from "@/lib/lylProject";
import { importedShapeFromStep } from "@/lib/stepImport";

(globalThis as unknown as { window: unknown }).window = { location: { href: pathToFileURL(resolve("apps/web/public") + "/").href } };

vi.mock("@/lib/brepKernel", async () => {
  const brep = await import("brepjs");
  const { OcctKernel } = await import("occt-wasm");
  const wasm = join(dirname(fileURLToPath(import.meta.resolve("occt-wasm"))), "occt-wasm.wasm");
  let ready: Promise<typeof brep> | null = null;
  let raw: Awaited<ReturnType<typeof OcctKernel.init>> | null = null;
  return {
    occtKernel: () => raw,
    loadBrepWithOcct: () =>
      (ready ??= (async () => {
        const kernel = await OcctKernel.init({ wasm });
        raw = kernel;
        brep.registerKernel("occt-wasm", brep.OcctWasmAdapter.fromKernel(kernel));
        return brep;
      })()),
  };
});

let exportShapesToStep: typeof import("@/lib/stepExport").exportShapesToStep;
let kernel: NonNullable<ReturnType<typeof import("@/lib/brepKernel").occtKernel>>;

const box: WorkplaneShape = {
  id: "acceptance-box",
  name: "Acceptance box",
  kind: "box",
  color: "#888888",
  x: 0,
  z: 0,
  elevation: 0,
  size: 100,
  width: 100,
  depth: 60,
  height: 40,
  rotation: 0,
};

beforeAll(async () => {
  ({ exportShapesToStep } = await import("@/lib/stepExport"));
  const { loadBrepWithOcct, occtKernel } = await import("@/lib/brepKernel");
  await loadBrepWithOcct();
  kernel = occtKernel()!;
});

describe("direct modeling acceptance box", () => {
  it("constructs valid exact B-Rep rotations for supported box face angles", async () => {
    for (const axis of ["x", "y", "z"] as const) {
      for (const side of [-1, 1] as const) {
        for (const angle of [0, 1, -1, 5, -5, 15, -15, 45, -45]) {
          const rotated = await rotateImportedPlanarFace(box, {
            shapeId: box.id,
            axis,
            side,
          }, angle);
          expect(rotated.ok).toBe(true);
          if (!rotated.ok) continue;
          if (angle === 0) {
            expect(rotated.shape).toBe(box);
            continue;
          }
          expect(rotated.shape.cadBrep).toBeTruthy();
          expect(rotated.shape.cadBrepFrame).toBeTruthy();
          const solid = kernel.fromBREP(rotated.shape.cadBrep!);
          const solids = kernel.isSolid(solid) ? [solid] : kernel.getSubShapes(solid, "solid");
          expect(solids).toHaveLength(1);
          expect(kernel.isValid(solids[0])).toBe(true);
          expect(kernel.getVolume(solids[0])).toBeGreaterThan(0);
          expect(kernel.getSubShapes(solids[0], "face")).toHaveLength(6);
          expect(kernel.getSubShapes(solids[0], "edge")).toHaveLength(12);
          expect(kernel.getSubShapes(solids[0], "shell")).toHaveLength(1);
          expect(kernel.getSubShapes(solids[0], "face").every((face) => kernel.surfaceType(face) === "plane")).toBe(true);
          const bounds = kernel.getBoundingBox(solids[0], false);
          expect(bounds.zmax - bounds.zmin).toBeGreaterThan(0);
          expect(bounds.ymax - bounds.ymin).toBeGreaterThan(0);
        }
      }
    }
  });

  it("moves a planar face, supports undo and redo, saves, and round-trips the result through STEP", async () => {
    const result = movePlanarBoxFace(box, { shapeId: box.id, axis: "x", side: 1 }, 20);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.shape).toMatchObject({ width: 120, depth: 60, height: 40, x: 10, elevation: 0 });

    const history = [
      editorHistoryEntry([box], []),
      editorHistoryEntry([result.shape], []),
    ];
    expect(historyStateAt(history, 0)?.shapes[0].width).toBe(100);
    expect(historyStateAt(history, 1)?.shapes[0].width).toBe(120);

    const project = await exportLylProject({
      projectId: "direct-modeling-acceptance",
      projectName: "Direct modeling acceptance",
      createdAt: 1_700_000_000_000,
      modifiedAt: 1_700_000_100_000,
      shapes: [result.shape],
      history,
      historyIndex: 1,
      assets: [],
      workspace: DEFAULT_WORKPLANE_WORKSPACE,
      snapGrid: DEFAULT_SNAP_GRID,
      placementElevation: 0,
    });
    const restored = await importLylProject(project);
    expect(restored.shapes[0]).toMatchObject({ width: 120, depth: 60, height: 40, x: 10 });
    expect(historyStateAt(restored.history, 0)?.shapes[0].width).toBe(100);
    expect(historyStateAt(restored.history, 1)?.shapes[0].width).toBe(120);

    const exported = await exportShapesToStep(restored.shapes);
    expect(exported.skipped).toEqual([]);
    expect(exported.exportedCount).toBe(1);
    const readBack = kernel.importStep(await exported.blob.text());
    const bounds = kernel.getBoundingBox(readBack, false);
    const solids = kernel.isSolid(readBack) ? [readBack] : kernel.getSubShapes(readBack, "solid");
    expect(solids).toHaveLength(1);
    expect(kernel.isValid(solids[0])).toBe(true);
    expect(bounds.xmax - bounds.xmin).toBeCloseTo(120, 6);
    expect(bounds.ymax - bounds.ymin).toBeCloseTo(60, 6);
    expect(bounds.zmax - bounds.zmin).toBeCloseTo(40, 6);
    expect(kernel.getVolume(solids[0])).toBeCloseTo(120 * 60 * 40, 5);
  });

  it("moves a planar face on a STEP-backed B-Rep and keeps it a valid solid", async () => {
    const source = await exportShapesToStep([box]);
    const imported = await importedShapeFromStep("Acceptance box.step", await source.blob.arrayBuffer());
    if (imported.importedMesh) imported.importedMesh.assetId = "original-step-source";
    const moved = await moveImportedPlanarFace(imported, {
      shapeId: imported.id,
      axis: "x",
      side: 1,
      pointLocal: [50, 20, 0],
      normalLocal: [1, 0, 0],
    }, 20);
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    expect(moved.shape).toMatchObject({ width: 120, depth: 60, height: 40, x: imported.x + 10 });
    expect(moved.shape.importedMesh?.brepStep).toBeTruthy();
    expect(moved.shape.importedMesh?.assetId).toBeUndefined();

    const pulledIn = await moveImportedPlanarFace(imported, {
      shapeId: imported.id,
      axis: "x",
      side: 1,
      pointLocal: [50, 20, 0],
      normalLocal: [1, 0, 0],
    }, -20);
    expect(pulledIn.ok).toBe(true);
    if (pulledIn.ok) expect(pulledIn.shape).toMatchObject({ width: 80, depth: 60, height: 40, x: imported.x - 10 });

    const saved = await exportLylProject({
      projectId: "direct-modeling-brep-acceptance",
      projectName: "Direct modeling B-Rep acceptance",
      createdAt: 1_700_000_000_000,
      modifiedAt: 1_700_000_100_000,
      shapes: [moved.shape],
      history: [editorHistoryEntry([moved.shape], [])],
      historyIndex: 0,
      assets: [],
      workspace: DEFAULT_WORKPLANE_WORKSPACE,
      snapGrid: DEFAULT_SNAP_GRID,
      placementElevation: 0,
    });
    const restored = await importLylProject(saved);
    expect(restored.shapes[0]).toMatchObject({ width: 120, depth: 60, height: 40 });
    expect(restored.shapes[0].importedMesh?.brepStep).toBeTruthy();

    const exported = await exportShapesToStep(restored.shapes);
    expect(exported.skipped).toEqual([]);
    const readBack = kernel.importStep(await exported.blob.text());
    const solids = kernel.isSolid(readBack) ? [readBack] : kernel.getSubShapes(readBack, "solid");
    expect(solids).toHaveLength(1);
    expect(kernel.isValid(solids[0])).toBe(true);
    expect(kernel.getVolume(solids[0])).toBeCloseTo(120 * 60 * 40, 5);
    const bounds = kernel.getBoundingBox(solids[0], false);
    expect(bounds.xmax - bounds.xmin).toBeCloseTo(120, 6);
    expect(bounds.ymax - bounds.ymin).toBeCloseTo(60, 6);
    expect(bounds.zmax - bounds.zmin).toBeCloseTo(40, 6);
  });

  it("rotates a planar face on a STEP-backed simple box and round-trips it", async () => {
    const source = await exportShapesToStep([box]);
    const imported = await importedShapeFromStep("Acceptance box.step", await source.blob.arrayBuffer());
    const rotated = await rotateImportedPlanarFace(imported, {
      shapeId: imported.id,
      axis: "x",
      side: 1,
      pointLocal: [50, 20, 0],
      normalLocal: [1, 0, 0],
    }, 5);
    expect(rotated.ok).toBe(true);
    if (!rotated.ok) return;
    expect(rotated.shape.importedMesh?.brepStep).toBeTruthy();

    const readBack = kernel.importStep(rotated.shape.importedMesh!.brepStep!);
    const solids = kernel.isSolid(readBack) ? [readBack] : kernel.getSubShapes(readBack, "solid");
    expect(solids).toHaveLength(1);
    expect(kernel.isValid(solids[0])).toBe(true);
    expect(kernel.getVolume(solids[0])).toBeGreaterThan(240000);

    const stepExport = await exportShapesToStep([rotated.shape]);
    expect(stepExport.skipped).toEqual([]);
    const reimported = kernel.importStep(await stepExport.blob.text());
    const reimportedSolids = kernel.isSolid(reimported) ? [reimported] : kernel.getSubShapes(reimported, "solid");
    expect(reimportedSolids).toHaveLength(1);
    expect(kernel.isValid(reimportedSolids[0])).toBe(true);
    expect(kernel.getSubShapes(reimportedSolids[0], "face").length).toBeGreaterThanOrEqual(6);
    expect(kernel.getVolume(reimportedSolids[0])).toBeGreaterThan(240000);
  });

  it("extends a STEP-backed planar face and keeps a valid solid", async () => {
    const source = await exportShapesToStep([box]);
    const imported = await importedShapeFromStep("Extended acceptance box.step", await source.blob.arrayBuffer());
    const extended = await extendImportedPlanarFace(imported, {
      shapeId: imported.id,
      axis: "x",
      side: 1,
      pointLocal: [50, 20, 0],
      normalLocal: [1, 0, 0],
    }, 10);
    expect(extended.ok).toBe(true);
    if (!extended.ok) return;
    expect(extended.shape.width).toBeGreaterThanOrEqual(110);
    expect(extended.shape.importedMesh?.brepStep).toBeTruthy();
    const readBack = kernel.importStep(extended.shape.importedMesh!.brepStep!);
    const solids = kernel.isSolid(readBack) ? [readBack] : kernel.getSubShapes(readBack, "solid");
    expect(solids).toHaveLength(1);
    expect(kernel.isValid(solids[0])).toBe(true);
  });

  it("moves a whole rotated STEP body and moves it again from stored B-Rep", async () => {
    const source = await exportShapesToStep([box]);
    const imported = await importedShapeFromStep("Rotated acceptance box.step", await source.blob.arrayBuffer());
    const rotatedImport = { ...imported, rotation: 30, rotationX: 0, rotationZ: 0 };
    const moved = await moveImportedPlanarFace(rotatedImport, {
      shapeId: rotatedImport.id,
      axis: "x",
      side: 1,
      pointLocal: [50, 20, 0],
      normalLocal: [1, 0, 0],
    }, 10);
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    expect(moved.shape.rotation).toBe(30);
    expect(moved.shape.importedMesh?.brepStep).toBeTruthy();

    const rotatedBox = await rotateImportedPlanarFace(box, {
      shapeId: box.id,
      axis: "x",
      side: 1,
    }, 5);
    expect(rotatedBox.ok).toBe(true);
    if (!rotatedBox.ok) return;
    expect(rotatedBox.shape.cadBrep).toBeTruthy();
    const angle = 5 * Math.PI / 180;
    const repeatedMove = await moveImportedPlanarFace(rotatedBox.shape, {
      shapeId: rotatedBox.shape.id,
      axis: "x",
      side: 1,
      pointLocal: [50, 20, 0],
      normalLocal: [Math.cos(angle), -Math.sin(angle), 0],
    }, 5);
    expect(repeatedMove.ok).toBe(true);
    if (!repeatedMove.ok) return;
    expect(repeatedMove.shape.cadBrep).toBeTruthy();
    const solid = kernel.fromBREP(repeatedMove.shape.cadBrep!);
    const solids = kernel.isSolid(solid) ? [solid] : kernel.getSubShapes(solid, "solid");
    expect(solids).toHaveLength(1);
    expect(kernel.isValid(solids[0])).toBe(true);

    const repeatedRotation = await rotateImportedPlanarFace(repeatedMove.shape, {
      shapeId: repeatedMove.shape.id,
      axis: "x",
      side: 1,
      pointLocal: [55, 20, 0],
      normalLocal: [1, 0, 0],
    }, -5);
    expect(repeatedRotation.ok).toBe(true);
    if (!repeatedRotation.ok) return;
    expect(repeatedRotation.shape.cadBrep).toBeTruthy();
    const repeatedSolid = kernel.fromBREP(repeatedRotation.shape.cadBrep!);
    const repeatedSolids = kernel.isSolid(repeatedSolid) ? [repeatedSolid] : kernel.getSubShapes(repeatedSolid, "solid");
    expect(repeatedSolids).toHaveLength(1);
    expect(kernel.isValid(repeatedSolids[0])).toBe(true);
    expect(kernel.getVolume(repeatedSolids[0])).toBeGreaterThan(0);
  });
});
