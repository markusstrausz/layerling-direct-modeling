import { beforeAll, describe, expect, it, vi } from "vitest";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join, resolve } from "node:path";
import type { ShapeHandle } from "occt-wasm";
import type { WorkplaneShape } from "@/types/layerling";
import { isDirectFeatureCylinderHit, movePlanarBoxFace } from "@/lib/directModeling";
import { moveImportedPlanarFace, rotateImportedPlanarFace, extendImportedPlanarFace, resizeImportedBoxChamfer, resizeImportedBoxFillet, resizeImportedBoxHole, resizeImportedBoxPocket, inspectImportedBoxFeatures } from "@/lib/geometryOperationService";
import { DEFAULT_SNAP_GRID, DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import { editorHistoryEntry, historyStateAt } from "@/lib/editorHistory";
import { exportLylProject, importLylProject } from "@/lib/lylProject";
import { importedShapeFromStep } from "@/lib/stepImport";
import { recognizeBoxFeatures, recognizeBoxHoles } from "@/lib/cadDirectFeatureRecognition";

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

function pickRenderedTriangle(shape: WorkplaneShape, curved: ShapeHandle) {
  const positions = shape.importedMesh!.positions;
  for (let i = 0; i < positions.length; i += 9) {
    const a = { x: positions[i], y: positions[i + 1], z: positions[i + 2] };
    const b = { x: positions[i + 3], y: positions[i + 4], z: positions[i + 5] };
    const c = { x: positions[i + 6], y: positions[i + 7], z: positions[i + 8] };
    const point = { x: (a.x + b.x + c.x) / 3, y: (a.y + b.y + c.y) / 3, z: (a.z + b.z + c.z) / 3 };
    const projected = kernel.projectPointOnFace(curved, point);
    if (Math.hypot(projected.x - point.x, projected.y - point.y, projected.z - point.z) > 0.01) continue;
    const ab = [b.x - a.x, b.y - a.y, b.z - a.z];
    const ac = [c.x - a.x, c.y - a.y, c.z - a.z];
    const n = [ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0]];
    const length = Math.hypot(...n);
    const uv = kernel.uvFromPoint(curved, projected);
    const real = kernel.surfaceNormal(curved, uv.u, uv.v);
    if (length < 1e-8 || (n[0] * real.x + n[1] * real.y + n[2] * real.z) / length < 0.99) continue;
    return { point: [point.x, point.y, point.z] as [number, number, number], normal: [n[0] / length, n[1] / length, n[2] / length] as [number, number, number] };
  }
  throw new Error("No matching rendered triangle found.");
}

describe("direct modeling acceptance box", () => {
  it("recognizes independent pockets without spreading a large vertex list into Math extrema", () => {
    const mark = kernel.checkpoint();
    const getSubShapes = kernel.getSubShapes.bind(kernel);
    const minimum = Math.min;
    const maximum = Math.max;
    try {
      const base = kernel.makeBox(40, 30, 20);
      const first = kernel.cut(base, kernel.translate(kernel.makeBox(8, 8, 6), 5, 5, 14));
      const source = kernel.cut(first, kernel.translate(kernel.makeBox(8, 8, 7), 25, 15, 13));
      const snapshot = kernel.importStep(kernel.exportStep(source));
      let expandedCount = 0;
      const topology = vi.spyOn(kernel, "getSubShapes").mockImplementation((shape, type) => {
        const found = getSubShapes(shape, type);
        if (type !== "vertex" || found.length <= 8) return found;
        const expanded = Array.from({ length: 100 }, () => found).flat();
        expandedCount = expanded.length;
        return expanded;
      });
      const minSpy = vi.spyOn(Math, "min").mockImplementation((...values) => {
        if (values.length > 1000) throw new RangeError("Too many Math.min arguments");
        return minimum(...values);
      });
      const maxSpy = vi.spyOn(Math, "max").mockImplementation((...values) => {
        if (values.length > 1000) throw new RangeError("Too many Math.max arguments");
        return maximum(...values);
      });
      let result;
      try {
        result = recognizeBoxFeatures(kernel, source);
      } finally {
        topology.mockRestore();
        minSpy.mockRestore();
        maxSpy.mockRestore();
      }
      expect(expandedCount).toBeGreaterThan(1000);
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error(result.reason);
      expect(result.features.filter((feature) => feature.kind === "pocket")).toHaveLength(2);
      expect(kernel.isValid(source)).toBe(true);
      expect(kernel.getSubShapes(source, "solid")).toHaveLength(1);
      expect(Math.abs(kernel.getVolume(kernel.cut(source, snapshot)))).toBeLessThan(1e-5);
      expect(Math.abs(kernel.getVolume(kernel.cut(snapshot, source)))).toBeLessThan(1e-5);
    } finally {
      kernel.releaseSince(mark);
    }
  });

  it("recognizes two independent pockets after STEP import despite construction and face order", () => {
    const mark = kernel.checkpoint();
    try {
      const pocketSpecs = [
        { x: 5, y: 5, z: 14, depth: 6 },
        { x: 25, y: 15, z: 13, depth: 7 },
      ];
      const sourceFor = (order: number[]) => order.reduce((solid, index) => {
        const feature = pocketSpecs[index];
        const tool = kernel.translate(kernel.makeBox(8, 8, feature.depth), feature.x, feature.y, feature.z);
        return kernel.cut(solid, tool);
      }, kernel.makeBox(40, 30, 20));
      for (const order of [[0, 1], [1, 0]]) {
        const source = kernel.importStep(kernel.exportStep(sourceFor(order)));
        const snapshot = kernel.importStep(kernel.exportStep(source));
        const getSubShapes = kernel.getSubShapes.bind(kernel);
        const topology = order[0] === 1 ? vi.spyOn(kernel, "getSubShapes").mockImplementation((shape, type) => {
          const found = getSubShapes(shape, type);
          return type === "face" ? found.reverse() : found;
        }) : null;
        let result;
        try {
          result = recognizeBoxFeatures(kernel, source);
        } finally {
          topology?.mockRestore();
        }
        expect(result.ok).toBe(true);
        if (!result.ok) throw new Error(result.reason);
        const pockets = result.features.filter((feature) => feature.kind === "pocket");
        expect(pockets).toHaveLength(2);
        const dimensions = pockets.map(({ depth, width, length }) => ({ depth, width, length }))
          .sort((a, b) => a.depth - b.depth);
        expect(dimensions.map((feature) => feature.depth)).toEqual([6, 7]);
        expect(dimensions.map((feature) => feature.width)).toEqual([8, 8]);
        expect(dimensions.map((feature) => feature.length)).toEqual([8, 8]);
        expect(kernel.isValid(source)).toBe(true);
        expect(kernel.getSubShapes(source, "solid")).toHaveLength(1);
        expect(kernel.getVolume(source)).toBeGreaterThan(0);
        expect(Math.abs(kernel.getVolume(kernel.cut(source, snapshot)))).toBeLessThan(1e-5);
        expect(Math.abs(kernel.getVolume(kernel.cut(snapshot, source)))).toBeLessThan(1e-5);
        const reference = kernel.importStep(kernel.exportStep(sourceFor([...order].reverse())));
        expect(Math.abs(kernel.getVolume(kernel.cut(source, reference)))).toBeLessThan(1e-5);
        expect(Math.abs(kernel.getVolume(kernel.cut(reference, source)))).toBeLessThan(1e-5);
      }
    } finally {
      kernel.releaseSince(mark);
    }
  });

  it("refuses three independent pockets without changing the STEP solid", () => {
    const mark = kernel.checkpoint();
    try {
      const specifications = [
        { x: 3, y: 4, z: 16, depth: 4 },
        { x: 15, y: 12, z: 15, depth: 5 },
        { x: 27, y: 20, z: 14, depth: 6 },
      ];
      const source = specifications.reduce((solid, feature) => {
        const tool = kernel.translate(kernel.makeBox(6, 6, feature.depth), feature.x, feature.y, feature.z);
        return kernel.cut(solid, tool);
      }, kernel.makeBox(40, 30, 20));
      const snapshot = kernel.importStep(kernel.exportStep(source));
      const result = recognizeBoxFeatures(kernel, source);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reason.length).toBeGreaterThan(0);
      expect(kernel.isValid(source)).toBe(true);
      expect(kernel.getSubShapes(source, "solid")).toHaveLength(1);
      expect(kernel.getVolume(source)).toBeGreaterThan(0);
      expect(Math.abs(kernel.getVolume(kernel.cut(source, snapshot)))).toBeLessThan(1e-5);
      expect(Math.abs(kernel.getVolume(kernel.cut(snapshot, source)))).toBeLessThan(1e-5);
    } finally {
      kernel.releaseSince(mark);
    }
  });

  it.each(["fillet", "pocket"] as const)("inspects a saved STEP box with a %s and an independent hole", async (kind) => {
    const base = kernel.makeBox(40, 30, 20);
    const edge = kernel.getSubShapes(base, "edge").find((candidate) => {
      const bounds = kernel.getBoundingBox(candidate, false);
      return Math.abs(bounds.xmax) < 1e-6 && Math.abs(bounds.zmax) < 1e-6;
    })!;
    const featured = kind === "fillet"
      ? kernel.fillet(base, [edge], 2)
      : kernel.cut(base, kernel.translate(kernel.makeBox(10, 8, 6), 12, 10, 15));
    const solid = kernel.cut(featured, kernel.translate(kernel.makeCylinder(2, 22), 32, 22, -1));
    const imported = await importedShapeFromStep(`${kind}-hole.step`, new TextEncoder().encode(kernel.exportStep(solid)).buffer);
    const project = await exportLylProject({
      projectId: `recognition-${kind}-hole`, projectName: "Recognition mixed box",
      createdAt: 1_700_000_000_000, modifiedAt: 1_700_000_100_000,
      shapes: [imported], history: [editorHistoryEntry([imported], [])], historyIndex: 0,
      assets: [], workspace: DEFAULT_WORKPLANE_WORKSPACE, snapGrid: DEFAULT_SNAP_GRID, placementElevation: 0,
    });
    const restored = await importLylProject(project);
    const shape = historyStateAt(restored.history, 0)?.shapes[0];
    if (!shape?.importedMesh?.brepStep) throw new Error("Missing restored STEP geometry.");
    const snapshot = structuredClone(shape);
    const result = await inspectImportedBoxFeatures(shape);
    if (!result.ok) throw new Error(result.reason);
    expect(result.features.map((feature) => feature.kind).sort()).toEqual([kind, "through-hole"].sort());
    expect(JSON.parse(JSON.stringify(result))).toEqual(result);
    expect(shape).toEqual(snapshot);
    const actual = kernel.importStep(shape.importedMesh.brepStep);
    const expected = kernel.importStep(imported.importedMesh!.brepStep!);
    expect(kernel.isValid(actual)).toBe(true);
    expect(kernel.getVolume(actual)).toBeGreaterThan(0);
    expect(Math.abs(kernel.getVolume(kernel.cut(actual, expected)))).toBeLessThan(1e-5);
    expect(Math.abs(kernel.getVolume(kernel.cut(expected, actual)))).toBeLessThan(1e-5);
  });

  it("inspects mixed chamfer and hole features in restored STEP project history", async () => {
    const base = kernel.makeBox(40, 30, 20);
    const edge = kernel.getSubShapes(base, "edge").find((candidate) => {
      const bounds = kernel.getBoundingBox(candidate, false);
      return Math.abs(bounds.xmax) < 1e-6 && Math.abs(bounds.zmax) < 1e-6;
    })!;
    const chamfered = kernel.chamfer(base, [edge], 2);
    const mixed = kernel.cut(chamfered, kernel.translate(kernel.makeCylinder(3, 22), 25, 15, -1));
    const before = await importedShapeFromStep("chamfer.step", new TextEncoder().encode(kernel.exportStep(chamfered)).buffer);
    const after = { ...await importedShapeFromStep("chamfer-hole.step", new TextEncoder().encode(kernel.exportStep(mixed)).buffer), id: before.id };
    const project = await exportLylProject({
      projectId: "recognition-mixed-box", projectName: "Recognition mixed box",
      createdAt: 1_700_000_000_000, modifiedAt: 1_700_000_100_000,
      shapes: [after], history: [editorHistoryEntry([before], []), editorHistoryEntry([after], [])],
      historyIndex: 1, assets: [], workspace: DEFAULT_WORKPLANE_WORKSPACE,
      snapGrid: DEFAULT_SNAP_GRID, placementElevation: 0,
    });
    const restored = await importLylProject(project);
    for (const index of [1, 0, 1]) {
      const shape = historyStateAt(restored.history, index)?.shapes[0];
      if (!shape?.importedMesh?.brepStep) throw new Error("Missing restored STEP geometry.");
      const snapshot = structuredClone(shape);
      const result = await inspectImportedBoxFeatures(shape);
      if (!result.ok) throw new Error(result.reason);
      expect(result.features.map((feature) => feature.kind).sort()).toEqual(index ? ["chamfer", "through-hole"] : ["chamfer"]);
      expect(JSON.parse(JSON.stringify(result))).toEqual(result);
      expect(shape).toEqual(snapshot);
      const actual = kernel.importStep(shape.importedMesh.brepStep);
      const expected = kernel.importStep([before, after][index].importedMesh!.brepStep!);
      expect(kernel.isValid(actual)).toBe(true);
      expect(kernel.getVolume(actual)).toBeGreaterThan(0);
      expect(Math.abs(kernel.getVolume(kernel.cut(actual, expected)))).toBeLessThan(1e-5);
      expect(Math.abs(kernel.getVolume(kernel.cut(expected, actual)))).toBeLessThan(1e-5);
    }
  });

  it.each(["fillet", "pocket"] as const)("inspects a restored chamfer and independent %s across project history", async (kind) => {
    const mark = kernel.checkpoint();
    try {
      const base = kernel.makeBox(40, 30, 20);
      const edge = kernel.getSubShapes(base, "edge").find((candidate) => {
        const bounds = kernel.getBoundingBox(candidate, false);
        return Math.abs(bounds.xmax) < 1e-6 && Math.abs(bounds.zmax) < 1e-6;
      })!;
      const chamfered = kernel.chamfer(base, [edge], 2);
      const opposite = kernel.getSubShapes(chamfered, "edge").find((candidate) => {
        const bounds = kernel.getBoundingBox(candidate, false);
        return Math.abs(bounds.xmin - 40) < 1e-6 && Math.abs(bounds.zmin - 20) < 1e-6;
      })!;
      const mixed = kind === "fillet"
        ? kernel.fillet(chamfered, [opposite], 3)
        : kernel.cut(chamfered, kernel.translate(kernel.makeBox(10, 8, 6), 12, 10, 15));
      const before = await importedShapeFromStep("chamfer.step", new TextEncoder().encode(kernel.exportStep(chamfered)).buffer);
      const after = { ...await importedShapeFromStep(`chamfer-${kind}.step`, new TextEncoder().encode(kernel.exportStep(mixed)).buffer), id: before.id };
      const project = await exportLylProject({
        projectId: `recursive-${kind}`, projectName: "Recursive feature recognition",
        createdAt: 1_700_000_000_000, modifiedAt: 1_700_000_100_000,
        shapes: [after], history: [editorHistoryEntry([before], []), editorHistoryEntry([after], [])],
        historyIndex: 1, assets: [], workspace: DEFAULT_WORKPLANE_WORKSPACE,
        snapGrid: DEFAULT_SNAP_GRID, placementElevation: 0,
      });
      const restored = await importLylProject(project);
      expect(restored.historyIndex).toBe(1);
      for (const index of [1, 0, 1]) {
        const shape = historyStateAt(restored.history, index)?.shapes[0];
        if (!shape?.importedMesh?.brepStep) throw new Error("Missing restored STEP geometry.");
        const snapshot = structuredClone(shape);
        const result = await inspectImportedBoxFeatures(shape);
        if (!result.ok) throw new Error(result.reason);
        expect(result.features.map((feature) => feature.kind).sort()).toEqual(index ? ["chamfer", kind].sort() : ["chamfer"]);
        expect(JSON.parse(JSON.stringify(result))).toEqual(result);
        expect(shape).toEqual(snapshot);
        const actual = kernel.importStep(shape.importedMesh.brepStep);
        const expectedStep = [before, after][index].importedMesh?.brepStep;
        if (!expectedStep) throw new Error("Missing original normalized STEP geometry.");
        const expected = kernel.importStep(expectedStep);
        expect(kernel.isValid(actual)).toBe(true);
        expect(kernel.getVolume(actual)).toBeGreaterThan(0);
        expect(Math.abs(kernel.getVolume(kernel.cut(actual, expected)))).toBeLessThan(1e-5);
        expect(Math.abs(kernel.getVolume(kernel.cut(expected, actual)))).toBeLessThan(1e-5);
      }
    } finally {
      kernel.releaseSince(mark);
    }
  });

  it("inspects two independent chamfers in restored STEP project history", async () => {
    const mark = kernel.checkpoint();
    try {
      const base = kernel.makeBox(40, 30, 20);
      const edgeAt = (body: ShapeHandle, which: number) => {
        const edge = kernel.getSubShapes(body, "edge").find((candidate) => {
          const bounds = kernel.getBoundingBox(candidate, false);
          return which === 0
            ? Math.abs(bounds.xmax) < 1e-6 && Math.abs(bounds.zmax) < 1e-6
            : Math.abs(bounds.ymax) < 1e-6 && Math.abs(bounds.zmin - 20) < 1e-6;
        });
        if (!edge) throw new Error("Missing independent box edge.");
        return edge;
      };
      const first = kernel.chamfer(base, [edgeAt(base, 0)], 2);
      const both = kernel.chamfer(first, [edgeAt(first, 1)], 3);
      const before = await importedShapeFromStep("one-chamfer.step", new TextEncoder().encode(kernel.exportStep(first)).buffer);
      const after = {
        ...await importedShapeFromStep("two-chamfers.step", new TextEncoder().encode(kernel.exportStep(both)).buffer),
        id: before.id,
      };
      const normalized = kernel.importStep(after.importedMesh!.brepStep!);
      const recognition = recognizeBoxFeatures(kernel, normalized);
      if (!recognition.ok) throw new Error(recognition.reason);
      const sourceSnapshot = structuredClone(after);
      for (const feature of recognition.features) {
        expect(feature.kind).toBe("chamfer");
        const picked = pickRenderedTriangle(after, feature.face);
        const selection = { shapeId: after.id, axis: "x" as const, side: 1 as const, pointLocal: picked.point, normalLocal: picked.normal };
        expect(await resizeImportedBoxChamfer(after, selection, 4)).toMatchObject({ ok: false });
        expect(after).toEqual(sourceSnapshot);
      }
      const project = await exportLylProject({
        projectId: "recognition-two-chamfers", projectName: "Recognition two chamfers",
        createdAt: 1_700_000_000_000, modifiedAt: 1_700_000_100_000,
        shapes: [after], history: [editorHistoryEntry([before], []), editorHistoryEntry([after], [])],
        historyIndex: 1, assets: [], workspace: DEFAULT_WORKPLANE_WORKSPACE,
        snapGrid: DEFAULT_SNAP_GRID, placementElevation: 0,
      });
      const restored = await importLylProject(project);
      for (const index of [1, 0, 1]) {
        const shape = historyStateAt(restored.history, index)?.shapes[0];
        if (!shape?.importedMesh?.brepStep) throw new Error("Missing restored STEP geometry.");
        const snapshot = structuredClone(shape);
        const result = await inspectImportedBoxFeatures(shape);
        if (!result.ok) throw new Error(result.reason);
        const chamfers = result.features.filter((feature) => feature.kind === "chamfer");
        expect(chamfers).toHaveLength(index + 1);
        const sizes = chamfers.map((feature) => feature.size).sort((a, b) => a - b);
        expect(sizes[0]).toBeCloseTo(2, 6);
        if (index) expect(sizes[1]).toBeCloseTo(3, 6);
        expect(JSON.parse(JSON.stringify(result))).toEqual(result);
        expect(shape).toEqual(snapshot);
        const actual = kernel.importStep(shape.importedMesh.brepStep);
        const original = kernel.importStep([before, after][index].importedMesh!.brepStep!);
        expect(kernel.isValid(actual)).toBe(true);
        expect(kernel.getSubShapes(actual, "solid")).toHaveLength(1);
        expect(kernel.getVolume(actual)).toBeGreaterThan(0);
        expect(Math.abs(kernel.getVolume(kernel.cut(actual, original)))).toBeLessThan(1e-5);
        expect(Math.abs(kernel.getVolume(kernel.cut(original, actual)))).toBeLessThan(1e-5);
      }
    } finally { kernel.releaseSince(mark); }
  });

  it("inspects saved chamfer, fillet and pocket history states without changing their STEP geometry", async () => {
    const makeEdgeTreatment = (kind: "chamfer" | "fillet") => {
      const base = kernel.makeBox(40, 30, 20);
      const edge = kernel.getSubShapes(base, "edge").find((candidate) => {
        const bounds = kernel.getBoundingBox(candidate, false);
        return Math.abs(bounds.xmax) < 1e-6 && Math.abs(bounds.zmax) < 1e-6;
      })!;
      return kind === "chamfer" ? kernel.chamfer(base, [edge], 2) : kernel.fillet(base, [edge], 2);
    };
    const pocket = kernel.cut(kernel.makeBox(40, 30, 20), kernel.translate(kernel.makeBox(10, 8, 6), 12, 10, 15));
    const solids = [makeEdgeTreatment("chamfer"), makeEdgeTreatment("fillet"), pocket];
    const kinds = ["chamfer", "fillet", "pocket"];
    const shapes: WorkplaneShape[] = [];
    for (const [index, solid] of solids.entries()) {
      const imported = await importedShapeFromStep(`${kinds[index]}.step`, new TextEncoder().encode(kernel.exportStep(solid)).buffer);
      shapes.push(index === 0 ? imported : { ...imported, id: shapes[0].id });
    }
    const history = shapes.map((shape) => editorHistoryEntry([shape], []));
    const project = await exportLylProject({
      projectId: "recognition-box-features", projectName: "Recognition box features",
      createdAt: 1_700_000_000_000, modifiedAt: 1_700_000_100_000,
      shapes: [shapes[2]], history, historyIndex: 2, assets: [],
      workspace: DEFAULT_WORKPLANE_WORKSPACE, snapGrid: DEFAULT_SNAP_GRID, placementElevation: 0,
    });
    const restored = await importLylProject(project);
    for (const index of [2, 1, 0, 1, 2]) {
      const shape = historyStateAt(restored.history, index)?.shapes[0];
      if (!shape?.importedMesh?.brepStep) throw new Error("Missing restored STEP geometry.");
      const snapshot = structuredClone(shape);
      const inspected = await inspectImportedBoxFeatures(shape);
      if (!inspected.ok) throw new Error(inspected.reason);
      expect(inspected.features).toHaveLength(1);
      const feature = inspected.features[0];
      expect(feature.kind).toBe(kinds[index]);
      expect(feature.faces).toHaveLength(index === 2 ? 5 : 1);
      expect(feature.edges).toHaveLength(4);
      expect(feature.faces.every((face) => face.area > 0 && Number.isFinite(face.center.x))).toBe(true);
      expect(feature.edges.every((edge) => edge.length > 0)).toBe(true);
      if (feature.kind === "pocket") {
        expect(feature.width).toBeCloseTo(8, 6);
        expect(feature.length).toBeCloseTo(10, 6);
        expect(feature.depth).toBeCloseTo(5, 6);
      } else if (feature.kind === "chamfer" || feature.kind === "fillet") {
        expect(feature.size).toBeCloseTo(2, 6);
      }
      expect(JSON.parse(JSON.stringify(inspected))).toEqual(inspected);
      expect(shape).toEqual(snapshot);
      const actual = kernel.importStep(shape.importedMesh.brepStep);
      const original = kernel.importStep(shapes[index].importedMesh!.brepStep!);
      expect(kernel.isValid(actual)).toBe(true);
      expect(kernel.getSubShapes(actual, "solid")).toHaveLength(1);
      expect(kernel.getVolume(actual)).toBeGreaterThan(0);
      expect(Math.abs(kernel.getVolume(kernel.cut(actual, original)))).toBeLessThan(1e-5);
      expect(Math.abs(kernel.getVolume(kernel.cut(original, actual)))).toBeLessThan(1e-5);
    }
  });

  it("inspects X-axis holes in restored STEP project history without changing the model", async () => {
    const turnToX = { point: { x: 0, y: 0, z: 0 }, direction: { x: 0, y: 1, z: 0 } };
    const cutter = (radius: number, length: number, x: number, y: number, z: number) =>
      kernel.translate(kernel.rotate(kernel.makeCylinder(radius, length), turnToX, Math.PI / 2), x, y, z);
    const raw = kernel.makeBox(20, 30, 50);
    const through = kernel.cut(raw, cutter(2, 22, -1, 8, 10));
    const mixed = kernel.cut(through, cutter(3, 9, 12, 20, 30));
    const before = await importedShapeFromStep("x-through.step", new TextEncoder().encode(kernel.exportStep(through)).buffer);
    const after = {
      ...await importedShapeFromStep("x-mixed.step", new TextEncoder().encode(kernel.exportStep(mixed)).buffer),
      id: before.id,
    };
    const history = [editorHistoryEntry([before], []), editorHistoryEntry([after], [])];
    const project = await exportLylProject({
      projectId: "recognition-x-axis", projectName: "Recognition X-axis",
      createdAt: 1_700_000_000_000, modifiedAt: 1_700_000_100_000,
      shapes: [after], history, historyIndex: 1, assets: [],
      workspace: DEFAULT_WORKPLANE_WORKSPACE, snapGrid: DEFAULT_SNAP_GRID, placementElevation: 0,
    });
    const restored = await importLylProject(project);
    expect(restored.historyIndex).toBe(1);
    for (const index of [1, 0, 1]) {
      const restoredShape = historyStateAt(restored.history, index)?.shapes[0];
      if (!restoredShape?.importedMesh?.brepStep) throw new Error("Missing restored STEP geometry.");
      const snapshot = structuredClone(restoredShape);
      const inspected = await inspectImportedBoxFeatures(restoredShape);
      if (!inspected.ok) throw new Error(inspected.reason);
      expect(inspected.features.filter((feature) => feature.kind === "through-hole")).toHaveLength(1);
      expect(inspected.features.filter((feature) => feature.kind === "blind-hole")).toHaveLength(index);
      expect(JSON.parse(JSON.stringify(inspected))).toEqual(inspected);
      expect(restoredShape).toEqual(snapshot);
      const actual = kernel.importStep(restoredShape.importedMesh.brepStep);
      const original = kernel.importStep([before, after][index].importedMesh!.brepStep!);
      expect(kernel.isValid(actual)).toBe(true);
      expect(kernel.getSubShapes(actual, "solid")).toHaveLength(1);
      expect(kernel.getVolume(actual)).toBeGreaterThan(0);
      expect(Math.abs(kernel.getVolume(kernel.cut(actual, original)))).toBeLessThan(1e-5);
      expect(Math.abs(kernel.getVolume(kernel.cut(original, actual)))).toBeLessThan(1e-5);
    }
  });

  it("recognizes Layerling Y-up holes in both restored project history states", async () => {
    const raw = kernel.makeBox(50, 30, 20);
    const through = kernel.cut(raw, kernel.translate(kernel.makeCylinder(2, 22), 10, 10, -1));
    const mixed = kernel.cut(through, kernel.translate(kernel.makeCylinder(3, 9), 25, 15, 12));
    const before = await importedShapeFromStep("through.step", new TextEncoder().encode(kernel.exportStep(through)).buffer);
    const after = {
      ...await importedShapeFromStep("mixed.step", new TextEncoder().encode(kernel.exportStep(mixed)).buffer),
      id: before.id,
    };
    const history = [editorHistoryEntry([before], []), editorHistoryEntry([after], [])];
    const project = await exportLylProject({
      projectId: "recognition-y-up",
      projectName: "Recognition Y-up",
      createdAt: 1_700_000_000_000,
      modifiedAt: 1_700_000_100_000,
      shapes: [after],
      history,
      historyIndex: 1,
      assets: [],
      workspace: DEFAULT_WORKPLANE_WORKSPACE,
      snapGrid: DEFAULT_SNAP_GRID,
      placementElevation: 0,
    });
    const restored = await importLylProject(project);
    expect(restored.historyIndex).toBe(1);
    for (const index of [1, 0, 1]) {
      const original = [before, after][index];
      const restoredShape = historyStateAt(restored.history, index)?.shapes[0];
      if (!restoredShape) throw new Error("Missing restored shape.");
      const beforeInspection = structuredClone(restoredShape);
      const inspected = await inspectImportedBoxFeatures(restoredShape);
      if (!inspected.ok) throw new Error(inspected.reason);
      expect(inspected.features.filter((feature) => feature.kind === "through-hole")).toHaveLength(1);
      expect(inspected.features.filter((feature) => feature.kind === "blind-hole")).toHaveLength(index);
      for (const feature of inspected.features) {
        if (feature.kind !== "through-hole" && feature.kind !== "blind-hole") throw new Error("Unexpected feature.");
        expect(feature.faces.map((face) => face.role)).toEqual(feature.kind === "blind-hole" ? ["primary", "bottom"] : ["primary"]);
        expect(feature.faces[0].surface).toBe("cylinder");
        expect(feature.edges.map((edge) => edge.curve)).toEqual(["circle", "circle"]);
        expect(Math.abs(feature.axis.y)).toBeCloseTo(1, 8);
        expect(feature.radius).toBeCloseTo(feature.kind === "blind-hole" ? 3 : 2, 6);
        expect(feature.depth).toBeCloseTo(feature.kind === "blind-hole" ? 8 : 20, 6);
        if (feature.kind === "blind-hole") expect(feature.opening).toBe("top");
      }
      expect(restoredShape).toEqual(beforeInspection);
      expect((await inspectImportedBoxFeatures({ ...restoredShape, rotation: 30 })).ok).toBe(false);
      expect((await inspectImportedBoxFeatures({ ...restoredShape, width: restoredShape.width * 2 })).ok).toBe(false);
      const step = restoredShape.importedMesh?.brepStep;
      expect(step).toBe(original.importedMesh?.brepStep);
      if (!step || !original.importedMesh?.brepStep) throw new Error("Missing STEP geometry in project history.");
      const originalSolid = kernel.importStep(original.importedMesh.brepStep);
      const restoredSolid = kernel.importStep(step);
      expect(kernel.isValid(restoredSolid)).toBe(true);
      expect(kernel.getVolume(restoredSolid)).toBeGreaterThan(0);
      expect(Math.abs(kernel.getVolume(kernel.cut(originalSolid, restoredSolid)))).toBeLessThan(1e-5);
      expect(Math.abs(kernel.getVolume(kernel.cut(restoredSolid, originalSolid)))).toBeLessThan(1e-5);
      const recognition = recognizeBoxHoles(kernel, restoredSolid);
      expect(recognition.ok).toBe(true);
      if (!recognition.ok) throw new Error(recognition.reason);
      const holes = [...recognition.holes].sort((a, b) => a.radius - b.radius);
      expect(holes.map((hole) => hole.kind)).toEqual(index === 0 ? ["through-hole"] : ["through-hole", "blind-hole"]);
      expect(holes.map((hole) => hole.radius)).toEqual(index === 0 ? [2] : [2, 3]);
      expect(holes.map((hole) => hole.depth)).toEqual(index === 0 ? [20] : [20, 8]);
      for (const hole of holes) {
        expect(Math.abs(hole.axis.y)).toBeCloseTo(1, 8);
        expect(kernel.surfaceType(hole.face)).toBe("cylinder");
      }
      if (index === 1) {
        const blind = holes[1];
        if (blind.kind !== "blind-hole") throw new Error("Missing blind hole.");
        expect(blind.opening).toBe("top");
        expect(kernel.getSurfaceArea(blind.bottomFace)).toBeCloseTo(Math.PI * 9, 6);
      }
      expect(Math.abs(kernel.getVolume(kernel.cut(originalSolid, restoredSolid)))).toBeLessThan(1e-5);
      expect(Math.abs(kernel.getVolume(kernel.cut(restoredSolid, originalSolid)))).toBeLessThan(1e-5);
    }
    const plain = await importedShapeFromStep("plain.step", new TextEncoder().encode(kernel.exportStep(raw)).buffer);
    const unsupported = await inspectImportedBoxFeatures(plain);
    expect(unsupported.ok).toBe(false);
    if (unsupported.ok) throw new Error("A box without holes must be refused.");
    expect(unsupported.reason).toBeTruthy();
  });

  it("rotates STEP box faces identically to primitive faces in both directions", async () => {
    const source = await exportShapesToStep([box]);
    const imported = await importedShapeFromStep("rotation-comparison.step", await source.blob.arrayBuffer());
    for (const axis of ["x", "y", "z"] as const) {
      for (const side of [-1, 1] as const) {
        for (const angle of [-5, 5]) {
          const pointLocal: [number, number, number] = axis === "x" ? [side * 50, 20, 0] : axis === "y" ? [0, side > 0 ? 40 : 0, 0] : [0, 20, side * 30];
          const normalLocal: [number, number, number] = axis === "x" ? [side, 0, 0] : axis === "y" ? [0, side, 0] : [0, 0, side];
          const primitive = await rotateImportedPlanarFace(box, { shapeId: box.id, axis, side }, angle);
          const step = await rotateImportedPlanarFace(imported, { shapeId: imported.id, axis, side, pointLocal, normalLocal }, angle);
          if (!primitive.ok) throw new Error(primitive.reason);
          if (!step.ok) throw new Error(step.reason);
          const expected = kernel.translate(kernel.fromBREP(primitive.shape.cadBrep!), primitive.shape.x, primitive.shape.elevation ?? 0, primitive.shape.z);
          const actual = kernel.translate(kernel.importStep(step.shape.importedMesh!.brepStep!), step.shape.x - imported.x, (step.shape.elevation ?? 0) - (imported.elevation ?? 0), step.shape.z - imported.z);
          expect(kernel.isValid(actual)).toBe(true);
          expect(kernel.getVolume(kernel.cut(expected, actual)), `${axis} ${side} ${angle}`).toBeCloseTo(0, 4);
          expect(kernel.getVolume(kernel.cut(actual, expected))).toBeCloseTo(0, 4);
        }
      }
    }
  });

  it("moves each STEP box face outward using its actual oriented normal", async () => {
    const source = await exportShapesToStep([box]);
    const imported = await importedShapeFromStep("move-faces.step", await source.blob.arrayBuffer());
    for (const axis of ["x", "y", "z"] as const) {
      for (const side of [-1, 1] as const) {
        const pointLocal: [number, number, number] = axis === "x" ? [side * 50, 20, 0] : axis === "y" ? [0, side > 0 ? 40 : 0, 0] : [0, 20, side * 30];
        const normalLocal: [number, number, number] = axis === "x" ? [side, 0, 0] : axis === "y" ? [0, side, 0] : [0, 0, side];
        const moved = await moveImportedPlanarFace(imported, { shapeId: imported.id, axis, side, pointLocal, normalLocal }, 10);
        if (!moved.ok) throw new Error(`${axis} ${side}: ${moved.reason}`);
        const solid = kernel.importStep(moved.shape.importedMesh!.brepStep!);
        expect(kernel.isValid(solid)).toBe(true);
        const expectedVolume = axis === "x" ? 110 * 60 * 40 : axis === "y" ? 100 * 60 * 50 : 100 * 70 * 40;
        expect(kernel.getVolume(solid), `${axis} ${side}`).toBeCloseTo(expectedVolume, 4);
      }
    }
  });

  it("uses the current face geometry for repeated STEP rotations and rejects stale selections", async () => {
    const source = await exportShapesToStep([box]);
    const imported = await importedShapeFromStep("repeated-rotation.step", await source.blob.arrayBuffer());
    const initialFace = {
      shapeId: imported.id, axis: "x" as const, side: 1 as const,
      pointLocal: [50, 20, 0] as [number, number, number],
      normalLocal: [1, 0, 0] as [number, number, number],
    };
    const first = await rotateImportedPlanarFace(imported, initialFace, 5);
    if (!first.ok) throw new Error(first.reason);
    expect(await rotateImportedPlanarFace(first.shape, initialFace, -5)).toMatchObject({ ok: false });
    const solid = kernel.importStep(first.shape.importedMesh!.brepStep!);
    const candidate = kernel.getSubShapes(solid, "face").find((face) => {
      const bounds = kernel.uvBounds(face);
      return kernel.surfaceNormal(face, (bounds.uMin + bounds.uMax) / 2, (bounds.vMin + bounds.vMax) / 2).x > 0.99;
    })!;
    const point = kernel.getSurfaceCenterOfMass(candidate);
    const uv = kernel.uvFromPoint(candidate, point);
    const normal = kernel.surfaceNormal(candidate, uv.u, uv.v);
    const currentFace = {
      ...initialFace,
      pointLocal: [point.x, point.y, point.z] as [number, number, number],
      normalLocal: [normal.x, normal.y, normal.z] as [number, number, number],
    };
    expect(await rotateImportedPlanarFace(first.shape, currentFace, -5)).toMatchObject({ ok: false });
    const second = await rotateImportedPlanarFace(first.shape, currentFace, 3);
    if (!second.ok) throw new Error(second.reason);
    const expected = await rotateImportedPlanarFace(imported, initialFace, 8);
    if (!expected.ok) throw new Error(expected.reason);
    const reference = kernel.translate(kernel.importStep(expected.shape.importedMesh!.brepStep!),
      expected.shape.x - imported.x, (expected.shape.elevation ?? 0) - (imported.elevation ?? 0), expected.shape.z - imported.z);
    const result = kernel.translate(kernel.importStep(second.shape.importedMesh!.brepStep!),
      second.shape.x - imported.x, (second.shape.elevation ?? 0) - (imported.elevation ?? 0), second.shape.z - imported.z);
    expect(kernel.getVolume(kernel.cut(reference, result))).toBeCloseTo(0, 4);
    expect(kernel.getVolume(kernel.cut(result, reference))).toBeCloseTo(0, 4);
  });

  it("refuses direct operations on scaled STEP and stored B-Rep shapes", async () => {
    const source = await exportShapesToStep([box]);
    const imported = await importedShapeFromStep("scaled.step", await source.blob.arrayBuffer());
    const face = {
      shapeId: imported.id, axis: "x" as const, side: 1 as const,
      pointLocal: [50, 20, 0] as [number, number, number],
      normalLocal: [1, 0, 0] as [number, number, number],
    };
    const scaled = { ...imported, width: imported.width + 10 };
    expect(await moveImportedPlanarFace(scaled, face, 5)).toMatchObject({ ok: false });
    expect(await extendImportedPlanarFace(scaled, face, 5)).toMatchObject({ ok: false });
    expect(await rotateImportedPlanarFace(scaled, face, 5)).toMatchObject({ ok: false });
    const rotated = await rotateImportedPlanarFace(box, { shapeId: box.id, axis: "x", side: 1 }, 5);
    if (!rotated.ok) throw new Error(rotated.reason);
    const scaledBrep = { ...rotated.shape, width: rotated.shape.width + 10 };
    const brepFace = { ...face, shapeId: scaledBrep.id };
    expect(await moveImportedPlanarFace(scaledBrep, brepFace, 5)).toMatchObject({ ok: false });
    expect(await extendImportedPlanarFace(scaledBrep, brepFace, 5)).toMatchObject({ ok: false });
    expect(await rotateImportedPlanarFace(scaledBrep, brepFace, 5)).toMatchObject({ ok: false });
  });

  it("adds successive angles on every STEP box face", async () => {
    const source = await exportShapesToStep([box]);
    const imported = await importedShapeFromStep("repeated-faces.step", await source.blob.arrayBuffer());
    for (const axis of ["x", "y", "z"] as const) {
      for (const side of [-1, 1] as const) {
        const mark = kernel.checkpoint();
        try {
          const pointLocal: [number, number, number] = axis === "x" ? [side * 50, 20, 0] : axis === "y" ? [0, side > 0 ? 40 : 0, 0] : [0, 20, side * 30];
          const normalLocal: [number, number, number] = axis === "x" ? [side, 0, 0] : axis === "y" ? [0, side, 0] : [0, 0, side];
          const initialFace = { shapeId: imported.id, axis, side, pointLocal, normalLocal };
          const first = await rotateImportedPlanarFace(imported, initialFace, 5);
          const expected = await rotateImportedPlanarFace(imported, initialFace, 8);
          if (!first.ok) throw new Error(first.reason);
          if (!expected.ok) throw new Error(expected.reason);
          const firstSolid = kernel.importStep(first.shape.importedMesh!.brepStep!);
          const candidate = kernel.getSubShapes(firstSolid, "face").find((face) => {
            const uv = kernel.uvBounds(face);
            const normal = kernel.surfaceNormal(face, (uv.uMin + uv.uMax) / 2, (uv.vMin + uv.vMax) / 2);
            return (axis === "x" ? normal.x : axis === "y" ? normal.y : normal.z) * side > 0.99;
          })!;
          const point = kernel.getSurfaceCenterOfMass(candidate);
          const uv = kernel.uvFromPoint(candidate, point);
          const normal = kernel.surfaceNormal(candidate, uv.u, uv.v);
          const second = await rotateImportedPlanarFace(first.shape, {
            ...initialFace, pointLocal: [point.x, point.y, point.z], normalLocal: [normal.x, normal.y, normal.z],
          }, 3);
          if (!second.ok) throw new Error(`${axis} ${side}: ${second.reason}`);
          const reference = kernel.translate(kernel.importStep(expected.shape.importedMesh!.brepStep!),
            expected.shape.x - imported.x, (expected.shape.elevation ?? 0) - (imported.elevation ?? 0), expected.shape.z - imported.z);
          const result = kernel.translate(kernel.importStep(second.shape.importedMesh!.brepStep!),
            second.shape.x - imported.x, (second.shape.elevation ?? 0) - (imported.elevation ?? 0), second.shape.z - imported.z);
          expect(kernel.getVolume(kernel.cut(reference, result)), `${axis} ${side}`).toBeCloseTo(0, 4);
          expect(kernel.getVolume(kernel.cut(result, reference)), `${axis} ${side}`).toBeCloseTo(0, 4);
        } finally {
          kernel.releaseSince(mark);
        }
      }
    }
  });

  it("rotates two different STEP faces against the current solid", async () => {
    const source = await exportShapesToStep([box]);
    const imported = await importedShapeFromStep("two-faces.step", await source.blob.arrayBuffer());
    const first = await rotateImportedPlanarFace(imported, {
      shapeId: imported.id, axis: "x", side: 1, pointLocal: [50, 20, 0], normalLocal: [1, 0, 0],
    }, 5);
    if (!first.ok) throw new Error(first.reason);
    const intermediate = kernel.importStep(first.shape.importedMesh!.brepStep!);
    const face = kernel.getSubShapes(intermediate, "face").find((candidate) => {
      const uv = kernel.uvBounds(candidate);
      return kernel.surfaceNormal(candidate, (uv.uMin + uv.uMax) / 2, (uv.vMin + uv.vMax) / 2).z > 0.999;
    })!;
    const point = kernel.getSurfaceCenterOfMass(face);
    const uv = kernel.uvFromPoint(face, point);
    const normal = kernel.surfaceNormal(face, uv.u, uv.v);
    const second = await rotateImportedPlanarFace(first.shape, {
      shapeId: first.shape.id, axis: "z", side: 1,
      pointLocal: [point.x, point.y, point.z], normalLocal: [normal.x, normal.y, normal.z],
    }, 3);
    if (!second.ok) throw new Error(second.reason);
    const result = kernel.translate(kernel.importStep(second.shape.importedMesh!.brepStep!),
      second.shape.x - imported.x, (second.shape.elevation ?? 0) - (imported.elevation ?? 0), second.shape.z - imported.z);
    const initial = kernel.importStep(imported.importedMesh!.brepStep!);
    const xSlope = Math.tan(5 * Math.PI / 180);
    const zSlope = Math.tan(3 * Math.PI / 180);
    const expectedVolume = 240000 + (60 * xSlope + 100 * zSlope) * 800 + xSlope * zSlope * 64000 / 3;
    expect(kernel.isValid(result)).toBe(true);
    expect(kernel.getVolume(result)).toBeCloseTo(expectedVolume, 3);
    expect(kernel.getVolume(kernel.cut(initial, result))).toBeCloseTo(0, 4);
  });

  it("resizes a picked STEP chamfer and persists the resulting exact geometry", async () => {
    const raw = kernel.makeBox(40, 30, 20);
    const edge = kernel.getSubShapes(raw, "edge").find((candidate) => {
      const bounds = kernel.getBoundingBox(candidate, false);
      return Math.abs(bounds.xmax) < 1e-6 && Math.abs(bounds.zmax) < 1e-6;
    })!;
    const original = kernel.chamfer(raw, [edge], 2);
    const text = kernel.exportStep(original);
    const imported = await importedShapeFromStep("chamfer.step", new TextEncoder().encode(text).buffer);
    const current = kernel.importStep(imported.importedMesh!.brepStep!);
    const selected = kernel.getSubShapes(current, "face").find((candidate) => {
      const bounds = kernel.getBoundingBox(candidate, false);
      return bounds.xmax - bounds.xmin > 0.1 && bounds.ymax - bounds.ymin > 0.1 && bounds.zmax - bounds.zmin > 0.1;
    })!;
    const point = kernel.getSurfaceCenterOfMass(selected);
    const uv = kernel.uvFromPoint(selected, point);
    const normal = kernel.surfaceNormal(selected, uv.u, uv.v);
    const face = {
      shapeId: imported.id,
      axis: "x" as const,
      side: 1 as const,
      pointLocal: [point.x, point.y, point.z] as [number, number, number],
      normalLocal: [normal.x, normal.y, normal.z] as [number, number, number],
    };
    expect(await rotateImportedPlanarFace(imported, face, 5)).toMatchObject({ ok: false });
    const result = await resizeImportedBoxChamfer(imported, face, 4);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.sourceFeatureSize).toBeCloseTo(2, 5);
    expect(await resizeImportedBoxChamfer(imported, face, Math.min(imported.width, imported.depth, imported.height) / 50)).toMatchObject({ ok: true });
    const changed = kernel.importStep(result.shape.importedMesh!.brepStep!);
    expect(kernel.isValid(changed)).toBe(true);
    expect(kernel.getVolume(changed)).toBeCloseTo(40 * 30 * 20 - 30 * 4 * 4 / 2, 4);
    const changedFace = kernel.getSubShapes(changed, "face").find((candidate) => {
      const bounds = kernel.getBoundingBox(candidate, false);
      return bounds.xmax - bounds.xmin > 0.1 && bounds.ymax - bounds.ymin > 0.1 && bounds.zmax - bounds.zmin > 0.1;
    })!;
    const changedPoint = kernel.getSurfaceCenterOfMass(changedFace);
    const changedUv = kernel.uvFromPoint(changedFace, changedPoint);
    const changedNormal = kernel.surfaceNormal(changedFace, changedUv.u, changedUv.v);
    const repeated = await resizeImportedBoxChamfer(result.shape, {
      ...face,
      pointLocal: [changedPoint.x, changedPoint.y, changedPoint.z],
      normalLocal: [changedNormal.x, changedNormal.y, changedNormal.z],
    }, 1);
    expect(repeated.ok).toBe(true);
    if (repeated.ok) {
      expect(kernel.getVolume(kernel.importStep(repeated.shape.importedMesh!.brepStep!))).toBeCloseTo(24000 - 30 / 2, 4);
    }
    expect(kernel.getVolume(kernel.importStep(imported.importedMesh!.brepStep!))).toBeCloseTo(40 * 30 * 20 - 30 * 2 * 2 / 2, 4);
    expect(await resizeImportedBoxChamfer({ ...imported, width: imported.width + 5 }, face, 4)).toMatchObject({ ok: false });
    expect(await resizeImportedBoxChamfer(imported, { ...face, pointLocal: [point.x + 100, point.y, point.z] }, 4)).toMatchObject({ ok: false });
    const plain = kernel.getSubShapes(current, "face").find((candidate) => !kernel.isSame(candidate, selected))!;
    const plainPoint = kernel.getSurfaceCenterOfMass(plain);
    const plainUv = kernel.uvFromPoint(plain, plainPoint);
    const plainNormal = kernel.surfaceNormal(plain, plainUv.u, plainUv.v);
    expect(await resizeImportedBoxChamfer(imported, {
      ...face,
      pointLocal: [plainPoint.x, plainPoint.y, plainPoint.z],
      normalLocal: [plainNormal.x, plainNormal.y, plainNormal.z],
    }, 4)).toMatchObject({ ok: false });

    const history = [editorHistoryEntry([imported], []), editorHistoryEntry([result.shape], [])];
    const project = await exportLylProject({
      projectId: "direct-chamfer", projectName: "Direct chamfer",
      createdAt: 1_700_000_000_000, modifiedAt: 1_700_000_100_000,
      shapes: [result.shape], history, historyIndex: 1, assets: [],
      workspace: DEFAULT_WORKPLANE_WORKSPACE, snapGrid: DEFAULT_SNAP_GRID, placementElevation: 0,
    });
    const restored = await importLylProject(project);
    expect(historyStateAt(restored.history, 0)?.shapes[0].importedMesh?.brepStep).toBe(imported.importedMesh!.brepStep);
    expect(historyStateAt(restored.history, 1)?.shapes[0].importedMesh?.brepStep).toBe(result.shape.importedMesh!.brepStep);
    const exported = await exportShapesToStep(restored.shapes);
    expect(exported.skipped).toEqual([]);
    expect(kernel.getVolume(kernel.importStep(await exported.blob.text()))).toBeCloseTo(24000 - 30 * 4 * 4 / 2, 4);
  });

  it("recognizes a reversed STEP chamfer face using its outward normal", async () => {
    const raw = kernel.makeBox(40, 30, 20);
    let tested = false;
    for (const edge of kernel.getSubShapes(raw, "edge")) {
      const chamfered = kernel.chamfer(raw, [edge], 2);
      const imported = await importedShapeFromStep("reversed-chamfer.step", new TextEncoder().encode(kernel.exportStep(chamfered)).buffer);
      const solid = kernel.importStep(imported.importedMesh!.brepStep!);
      const face = kernel.getSubShapes(solid, "face").find((candidate) => {
        const bounds = kernel.getBoundingBox(candidate, false);
        if (kernel.shapeOrientation(candidate) !== "reversed"
          || bounds.xmax - bounds.xmin < 0.1 || bounds.ymax - bounds.ymin < 0.1 || bounds.zmax - bounds.zmin < 0.1) return false;
        const uv = kernel.uvBounds(candidate);
        const normal = kernel.surfaceNormal(candidate, (uv.uMin + uv.uMax) / 2, (uv.vMin + uv.vMax) / 2);
        return normal.x < -0.1 || normal.y < -0.1 || normal.z < -0.1;
      });
      if (!face) continue;
      const point = kernel.getSurfaceCenterOfMass(face);
      const uv = kernel.uvFromPoint(face, point);
      const normal = kernel.surfaceNormal(face, uv.u, uv.v);
      const result = await resizeImportedBoxChamfer(imported, {
        shapeId: imported.id, axis: "x", side: -1,
        pointLocal: [point.x, point.y, point.z], normalLocal: [normal.x, normal.y, normal.z],
      }, 4);
      if (!result.ok) throw new Error(result.reason);
      expect(kernel.isValid(kernel.importStep(result.shape.importedMesh!.brepStep!))).toBe(true);
      tested = true;
      break;
    }
    expect(tested).toBe(true);
  });

  it("resizes a picked STEP fillet using a real tessellated triangle", async () => {
    const raw = kernel.makeBox(40, 30, 20);
    const edge = kernel.getSubShapes(raw, "edge").find((candidate) => {
      const bounds = kernel.getBoundingBox(candidate, false);
      return Math.abs(bounds.xmax) < 1e-6 && Math.abs(bounds.zmax) < 1e-6;
    })!;
    const original = kernel.fillet(raw, [edge], 2);
    const imported = await importedShapeFromStep("fillet.step", new TextEncoder().encode(kernel.exportStep(original)).buffer);
    const solid = kernel.importStep(imported.importedMesh!.brepStep!);
    const curved = kernel.getSubShapes(solid, "face").find((face) => kernel.surfaceType(face) === "cylinder")!;
    const picked = pickRenderedTriangle(imported, curved);
    const selection = { shapeId: imported.id, axis: "x" as const, side: 1 as const, pointLocal: picked.point, normalLocal: picked.normal };
    expect(await resizeImportedBoxHole(imported, selection, 1)).toMatchObject({ ok: false });
    const result = await resizeImportedBoxFillet(imported, selection, 4);
    if (!result.ok) throw new Error(result.reason);
    expect(result.sourceCylinder?.radius).toBeCloseTo(2, 5);
    expect(isDirectFeatureCylinderHit(result.sourceCylinder!, picked.point, picked.normal, picked.point, picked.normal)).toBe(true);
    const changed = kernel.importStep(result.shape.importedMesh!.brepStep!);
    expect(kernel.isValid(changed)).toBe(true);
    expect(kernel.getVolume(changed)).toBeCloseTo(24000 - 30 * 16 * (1 - Math.PI / 4), 4);
    const changedFace = kernel.getSubShapes(changed, "face").find((face) => kernel.surfaceType(face) === "cylinder")!;
    const bounds = kernel.uvBounds(changedFace);
    const u = (bounds.uMin + bounds.uMax) / 2;
    const v = (bounds.vMin + bounds.vMax) / 2;
    const point = kernel.pointOnSurface(changedFace, u, v);
    const normal = kernel.surfaceNormal(changedFace, u, v);
    const repeated = await resizeImportedBoxFillet(result.shape, {
      ...selection, pointLocal: [point.x, point.y, point.z], normalLocal: [normal.x, normal.y, normal.z],
    }, 1);
    if (!repeated.ok) throw new Error(repeated.reason);
    expect(kernel.getVolume(kernel.importStep(repeated.shape.importedMesh!.brepStep!))).toBeCloseTo(24000 - 30 * (1 - Math.PI / 4), 4);
    expect(kernel.getVolume(kernel.importStep(imported.importedMesh!.brepStep!))).toBeCloseTo(24000 - 30 * 4 * (1 - Math.PI / 4), 4);
    expect(await resizeImportedBoxFillet(imported, { ...selection, pointLocal: [1000, 1000, 1000] }, 4)).toMatchObject({ ok: false });
    expect(await resizeImportedBoxFillet({ ...imported, width: imported.width + 2 }, selection, 4)).toMatchObject({ ok: false });
    const history = [editorHistoryEntry([imported], []), editorHistoryEntry([result.shape], [])];
    const project = await exportLylProject({
      projectId: "direct-fillet", projectName: "Direct fillet",
      createdAt: 1_700_000_000_000, modifiedAt: 1_700_000_100_000,
      shapes: [result.shape], history, historyIndex: 1, assets: [],
      workspace: DEFAULT_WORKPLANE_WORKSPACE, snapGrid: DEFAULT_SNAP_GRID, placementElevation: 0,
    });
    const restored = await importLylProject(project);
    expect(historyStateAt(restored.history, 0)?.shapes[0].importedMesh?.brepStep).toBe(imported.importedMesh!.brepStep);
    expect(historyStateAt(restored.history, 1)?.shapes[0].importedMesh?.brepStep).toBe(result.shape.importedMesh!.brepStep);
    const exported = await exportShapesToStep(restored.shapes);
    expect(exported.skipped).toEqual([]);
    expect(kernel.getVolume(kernel.importStep(await exported.blob.text()))).toBeCloseTo(24000 - 30 * 16 * (1 - Math.PI / 4), 4);
  });

  it("recognizes and resizes a STEP through-hole without confusing it with a fillet", async () => {
    const raw = kernel.makeBox(40, 30, 20);
    const drill = kernel.translate(kernel.makeCylinder(2, 22), 20, 15, -1);
    const source = kernel.cut(raw, drill);
    const imported = await importedShapeFromStep("hole.step", new TextEncoder().encode(kernel.exportStep(source)).buffer);
    const solid = kernel.importStep(imported.importedMesh!.brepStep!);
    const face = kernel.getSubShapes(solid, "face").find((candidate) => kernel.surfaceType(candidate) === "cylinder")!;
    const picked = pickRenderedTriangle(imported, face);
    const selection = {
      shapeId: imported.id, axis: "x" as const, side: 1 as const,
      pointLocal: picked.point,
      normalLocal: picked.normal,
    };
    expect(await resizeImportedBoxFillet(imported, selection, 1)).toMatchObject({ ok: false });
    const result = await resizeImportedBoxHole(imported, selection, 4);
    if (!result.ok) throw new Error(result.reason);
    expect(result.sourceCylinder?.radius).toBeCloseTo(2, 5);
    expect(isDirectFeatureCylinderHit(result.sourceCylinder!, picked.point, picked.normal, picked.point, picked.normal)).toBe(true);
    const changed = kernel.importStep(result.shape.importedMesh!.brepStep!);
    expect(kernel.isValid(changed)).toBe(true);
    expect(kernel.getVolume(changed)).toBeCloseTo(24000 - Math.PI * 16 * 20, 4);
    const changedFace = kernel.getSubShapes(changed, "face").find((candidate) => kernel.surfaceType(candidate) === "cylinder")!;
    const changedBounds = kernel.uvBounds(changedFace);
    const changedU = (changedBounds.uMin + changedBounds.uMax) / 2;
    const changedV = (changedBounds.vMin + changedBounds.vMax) / 2;
    const changedPoint = kernel.pointOnSurface(changedFace, changedU, changedV);
    const changedNormal = kernel.surfaceNormal(changedFace, changedU, changedV);
    const repeated = await resizeImportedBoxHole(result.shape, {
      ...selection,
      pointLocal: [changedPoint.x, changedPoint.y, changedPoint.z],
      normalLocal: [changedNormal.x, changedNormal.y, changedNormal.z],
    }, 1);
    if (!repeated.ok) throw new Error(repeated.reason);
    expect(kernel.getVolume(kernel.importStep(repeated.shape.importedMesh!.brepStep!))).toBeCloseTo(24000 - Math.PI * 20, 4);
    expect(await resizeImportedBoxHole(imported, { ...selection, pointLocal: [1000, 1000, 1000] }, 4)).toMatchObject({ ok: false });
    const history = [editorHistoryEntry([imported], []), editorHistoryEntry([result.shape], [])];
    const project = await exportLylProject({
      projectId: "direct-hole", projectName: "Direct hole",
      createdAt: 1_700_000_000_000, modifiedAt: 1_700_000_100_000,
      shapes: [result.shape], history, historyIndex: 1, assets: [],
      workspace: DEFAULT_WORKPLANE_WORKSPACE, snapGrid: DEFAULT_SNAP_GRID, placementElevation: 0,
    });

    const restored = await importLylProject(project);
    expect(historyStateAt(restored.history, 0)?.shapes[0].importedMesh?.brepStep).toBe(imported.importedMesh!.brepStep);
    expect(historyStateAt(restored.history, 1)?.shapes[0].importedMesh?.brepStep).toBe(result.shape.importedMesh!.brepStep);
    const exported = await exportShapesToStep(restored.shapes);
    expect(exported.skipped).toEqual([]);
    expect(kernel.getVolume(kernel.importStep(await exported.blob.text()))).toBeCloseTo(24000 - Math.PI * 16 * 20, 4);
  });

  it.each(["x", "y", "z"] as const)("resizes only the middle of three %s-axis through holes and preserves project history", async (axis) => {
    const mark = kernel.checkpoint();
    try {
      const makeBody = (middleRadius: number) => {
        let body = kernel.makeBox(100, 60, 40);
        for (const [x, radius] of [[20, 2], [50, middleRadius], [80, 4]]) {
          body = kernel.cut(body, kernel.translate(kernel.makeCylinder(radius, 42), x, 30, -1));
        }
        return axis === "z" ? body : kernel.rotate(body, {
          point: { x: 0, y: 0, z: 0 },
          direction: axis === "x" ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 },
        }, Math.PI / 2);
      };
      const original = makeBody(3);
      const imported = await importedShapeFromStep("three-holes.step", new TextEncoder().encode(kernel.exportStep(original)).buffer);
      const normalized = kernel.importStep(imported.importedMesh!.brepStep!);
      const holes = recognizeBoxHoles(kernel, normalized);
      if (!holes.ok) throw new Error(holes.reason);
      expect(holes.holes).toHaveLength(3);
      const middle = holes.holes.find((hole) => Math.abs(hole.radius - 3) < 1e-6);
      if (!middle) throw new Error("Missing middle through hole.");
      const picked = pickRenderedTriangle(imported, middle.face);
      const selection = { shapeId: imported.id, axis: "x" as const, side: 1 as const, pointLocal: picked.point, normalLocal: picked.normal };
      const snapshot = structuredClone(imported);
      const probe = Math.min(imported.width, imported.depth, imported.height) / 50;
      const identified = await resizeImportedBoxHole(imported, selection, probe);
      expect(identified.ok).toBe(true);
      if (identified.ok) expect(identified.sourceCylinder?.radius).toBeCloseTo(3, 5);
      for (const radius of [0, 26, 27, 30]) {
        expect(await resizeImportedBoxHole(imported, selection, radius)).toMatchObject({ ok: false });
      }
      expect(imported).toEqual(snapshot);
      for (const radius of [5, 1.5]) {
        const result = await resizeImportedBoxHole(imported, selection, radius);
        if (!result.ok) throw new Error(result.reason);
        const reference = await importedShapeFromStep("reference.step", new TextEncoder().encode(kernel.exportStep(makeBody(radius))).buffer);
        const expected = kernel.importStep(reference.importedMesh!.brepStep!);
        const actual = kernel.importStep(result.shape.importedMesh!.brepStep!);
        expect(kernel.isValid(actual)).toBe(true);
        expect(kernel.getSubShapes(actual, "solid")).toHaveLength(1);
        expect(kernel.getVolume(actual)).toBeGreaterThan(0);
        expect(Math.abs(kernel.getVolume(kernel.cut(actual, expected)))).toBeLessThan(1e-5);
        expect(Math.abs(kernel.getVolume(kernel.cut(expected, actual)))).toBeLessThan(1e-5);
        expect(imported).toEqual(snapshot);
        const project = await exportLylProject({
          projectId: "three-holes", projectName: "Three holes",
          createdAt: 1_700_000_000_000, modifiedAt: 1_700_000_100_000,
          shapes: [result.shape], history: [editorHistoryEntry([imported], []), editorHistoryEntry([result.shape], [])],
          historyIndex: 1, assets: [], workspace: DEFAULT_WORKPLANE_WORKSPACE,
          snapGrid: DEFAULT_SNAP_GRID, placementElevation: 0,
        });
        const restored = await importLylProject(project);
        for (const [index, referenceBody] of [[0, normalized], [1, expected]] as const) {
          const step = historyStateAt(restored.history, index)?.shapes[0].importedMesh?.brepStep;
          if (!step) throw new Error("Missing project history STEP geometry.");
          const restoredBody = kernel.importStep(step);
          expect(kernel.isValid(restoredBody)).toBe(true);
          expect(kernel.getSubShapes(restoredBody, "solid")).toHaveLength(1);
          expect(kernel.getVolume(restoredBody)).toBeGreaterThan(0);
          expect(Math.abs(kernel.getVolume(kernel.cut(restoredBody, referenceBody)))).toBeLessThan(1e-5);
          expect(Math.abs(kernel.getVolume(kernel.cut(referenceBody, restoredBody)))).toBeLessThan(1e-5);
        }
        const actualExport = await exportShapesToStep(restored.shapes);
        const expectedExport = await exportShapesToStep([reference]);
        expect(actualExport.skipped).toEqual([]);
        expect(expectedExport.skipped).toEqual([]);
        const exported = kernel.importStep(await actualExport.blob.text());
        const expectedStep = kernel.importStep(await expectedExport.blob.text());
        expect(kernel.isValid(exported)).toBe(true);
        expect(kernel.getSubShapes(exported, "solid")).toHaveLength(1);
        expect(kernel.getVolume(exported)).toBeGreaterThan(0);
        expect(Math.abs(kernel.getVolume(kernel.cut(exported, expectedStep)))).toBeLessThan(1e-5);
        expect(Math.abs(kernel.getVolume(kernel.cut(expectedStep, exported)))).toBeLessThan(1e-5);
      }
    } finally { kernel.releaseSince(mark); }
  });

  it("changes an independent pocket depth while preserving a through hole", async () => {
    const mark = kernel.checkpoint();
    try {
      const makePocket = (solid: ShapeHandle, depth: number) =>
        kernel.cut(solid, kernel.translate(kernel.makeBox(10, 8, depth + 1), 12, 10, 20 - depth));
      const drill = (solid: ShapeHandle) =>
        kernel.cut(solid, kernel.translate(kernel.makeCylinder(2, 22), 32, 22, -1));
      const source = drill(makePocket(kernel.makeBox(40, 30, 20), 5));
      const imported = await importedShapeFromStep("pocket-hole.step", new TextEncoder().encode(kernel.exportStep(source)).buffer);
      const normalized = kernel.importStep(imported.importedMesh!.brepStep!);
      const recognized = recognizeBoxFeatures(kernel, normalized);
      if (!recognized.ok) throw new Error(recognized.reason);
      const pocket = recognized.features.find((item) => item.kind === "pocket");
      if (!pocket) throw new Error("Missing pocket.");
      const picked = pickRenderedTriangle(imported, pocket.face);
      const selection = { shapeId: imported.id, axis: "x" as const, side: 1 as const, pointLocal: picked.point, normalLocal: picked.normal };
      const snapshot = structuredClone(imported);
      expect((await resizeImportedBoxPocket(imported, selection, Math.min(imported.width, imported.depth, imported.height) / 50)).ok).toBe(true);
      expect(await resizeImportedBoxPocket(imported, selection, 21)).toMatchObject({ ok: false });
      expect(imported).toEqual(snapshot);
      for (const depth of [7, 3]) {
        const result = await resizeImportedBoxPocket(imported, selection, depth);
        if (!result.ok) throw new Error(result.reason);
        expect(result.sourceFeatureSize).toBeCloseTo(5, 5);
        const reference = makePocket(drill(kernel.makeBox(40, 30, 20)), depth);
        const expectedShape = await importedShapeFromStep("reference.step", new TextEncoder().encode(kernel.exportStep(reference)).buffer);
        const expected = kernel.importStep(expectedShape.importedMesh!.brepStep!);
        const actual = kernel.importStep(result.shape.importedMesh!.brepStep!);
        expect(kernel.isValid(actual)).toBe(true);
        expect(kernel.getSubShapes(actual, "solid")).toHaveLength(1);
        expect(kernel.getVolume(actual)).toBeGreaterThan(0);
        expect(Math.abs(kernel.getVolume(kernel.cut(actual, expected)))).toBeLessThan(1e-5);
        expect(Math.abs(kernel.getVolume(kernel.cut(expected, actual)))).toBeLessThan(1e-5);
        expect(imported).toEqual(snapshot);
        const project = await exportLylProject({
          projectId: "pocket-hole", projectName: "Pocket and hole",
          createdAt: 1_700_000_000_000, modifiedAt: 1_700_000_100_000,
          shapes: [result.shape], history: [editorHistoryEntry([imported], []), editorHistoryEntry([result.shape], [])],
          historyIndex: 1, assets: [], workspace: DEFAULT_WORKPLANE_WORKSPACE,
          snapGrid: DEFAULT_SNAP_GRID, placementElevation: 0,
        });
        const restored = await importLylProject(project);
        for (const [index, referenceBody] of [[0, normalized], [1, expected]] as const) {
          const step = historyStateAt(restored.history, index)?.shapes[0].importedMesh?.brepStep;
          if (!step) throw new Error("Missing project history STEP geometry.");
          const restoredBody = kernel.importStep(step);
          expect(kernel.isValid(restoredBody)).toBe(true);
          expect(kernel.getSubShapes(restoredBody, "solid")).toHaveLength(1);
          expect(kernel.getVolume(restoredBody)).toBeGreaterThan(0);
          expect(Math.abs(kernel.getVolume(kernel.cut(restoredBody, referenceBody)))).toBeLessThan(1e-5);
          expect(Math.abs(kernel.getVolume(kernel.cut(referenceBody, restoredBody)))).toBeLessThan(1e-5);
        }
        const exported = await exportShapesToStep(restored.shapes);
        const referenceExport = await exportShapesToStep([expectedShape]);
        expect(exported.skipped).toEqual([]);
        expect(referenceExport.skipped).toEqual([]);
        const roundtrip = kernel.importStep(await exported.blob.text());
        const expectedStep = kernel.importStep(await referenceExport.blob.text());
        expect(kernel.isValid(roundtrip)).toBe(true);
        expect(kernel.getSubShapes(roundtrip, "solid")).toHaveLength(1);
        expect(kernel.getVolume(roundtrip)).toBeGreaterThan(0);
        expect(Math.abs(kernel.getVolume(kernel.cut(roundtrip, expectedStep)))).toBeLessThan(1e-5);
        expect(Math.abs(kernel.getVolume(kernel.cut(expectedStep, roundtrip)))).toBeLessThan(1e-5);
      }
    } finally { kernel.releaseSince(mark); }
  });

  it("resizes an independent chamfer while preserving a fillet", async () => {
    const mark = kernel.checkpoint();
    try {
      const feature = (body: ShapeHandle, kind: "chamfer" | "fillet", size: number) => {
        const solid = kernel.isSolid(body) ? body : kernel.getSubShapes(body, "solid")[0];
        const edge = kernel.getSubShapes(solid, "edge").find((candidate) => {
          const bounds = kernel.getBoundingBox(candidate, false);
          return kind === "chamfer" ? Math.abs(bounds.xmax) < 1e-6 && Math.abs(bounds.zmax) < 1e-6
            : Math.abs(bounds.xmin - 40) < 1e-6 && Math.abs(bounds.zmin - 20) < 1e-6;
        });
        if (!edge) throw new Error("Missing edge treatment edge.");
        return kind === "chamfer" ? kernel.chamfer(solid, [edge], size) : kernel.fillet(solid, [edge], size);
      };
      const source = feature(feature(kernel.makeBox(40, 30, 20), "chamfer", 2), "fillet", 3);
      const imported = await importedShapeFromStep("chamfer-fillet.step", new TextEncoder().encode(kernel.exportStep(source)).buffer);
      const normalized = kernel.importStep(imported.importedMesh!.brepStep!);
      const recognized = recognizeBoxFeatures(kernel, normalized);
      if (!recognized.ok) throw new Error(recognized.reason);
      const chamfer = recognized.features.find((item) => item.kind === "chamfer");
      if (!chamfer) throw new Error("Missing chamfer.");
      const picked = pickRenderedTriangle(imported, chamfer.face);
      const selection = { shapeId: imported.id, axis: "x" as const, side: 1 as const, pointLocal: picked.point, normalLocal: picked.normal };
      const snapshot = structuredClone(imported);
      expect((await resizeImportedBoxChamfer(imported, selection, Math.min(imported.width, imported.depth, imported.height) / 50)).ok).toBe(true);
      expect(await resizeImportedBoxChamfer(imported, selection, 25)).toMatchObject({ ok: false });
      expect(imported).toEqual(snapshot);
      for (const distance of [3, 1]) {
        const result = await resizeImportedBoxChamfer(imported, selection, distance);
        if (!result.ok) throw new Error(result.reason);
        expect(result.sourceFeatureSize).toBeCloseTo(2, 5);
        const reference = feature(feature(kernel.makeBox(40, 30, 20), "fillet", 3), "chamfer", distance);
        const expectedShape = await importedShapeFromStep("reference.step", new TextEncoder().encode(kernel.exportStep(reference)).buffer);
        const expected = kernel.importStep(expectedShape.importedMesh!.brepStep!);
        const actual = kernel.importStep(result.shape.importedMesh!.brepStep!);
        expect(kernel.isValid(actual)).toBe(true);
        expect(kernel.getSubShapes(actual, "solid")).toHaveLength(1);
        expect(kernel.getVolume(actual)).toBeGreaterThan(0);
        expect(Math.abs(kernel.getVolume(kernel.cut(actual, expected)))).toBeLessThan(1e-5);
        expect(Math.abs(kernel.getVolume(kernel.cut(expected, actual)))).toBeLessThan(1e-5);
        expect(imported).toEqual(snapshot);
        const project = await exportLylProject({
          projectId: "chamfer-fillet", projectName: "Chamfer and fillet",
          createdAt: 1_700_000_000_000, modifiedAt: 1_700_000_100_000,
          shapes: [result.shape], history: [editorHistoryEntry([imported], []), editorHistoryEntry([result.shape], [])],
          historyIndex: 1, assets: [], workspace: DEFAULT_WORKPLANE_WORKSPACE,
          snapGrid: DEFAULT_SNAP_GRID, placementElevation: 0,
        });
        const restored = await importLylProject(project);
        for (const [index, referenceBody] of [[0, normalized], [1, expected]] as const) {
          const step = historyStateAt(restored.history, index)?.shapes[0].importedMesh?.brepStep;
          if (!step) throw new Error("Missing project history STEP geometry.");
          const restoredBody = kernel.importStep(step);
          expect(kernel.isValid(restoredBody)).toBe(true);
          expect(kernel.getSubShapes(restoredBody, "solid")).toHaveLength(1);
          expect(kernel.getVolume(restoredBody)).toBeGreaterThan(0);
          expect(Math.abs(kernel.getVolume(kernel.cut(restoredBody, referenceBody)))).toBeLessThan(1e-5);
          expect(Math.abs(kernel.getVolume(kernel.cut(referenceBody, restoredBody)))).toBeLessThan(1e-5);
        }
        const exported = await exportShapesToStep(restored.shapes);
        const referenceExport = await exportShapesToStep([expectedShape]);
        expect(exported.skipped).toEqual([]);
        expect(referenceExport.skipped).toEqual([]);
        const roundtrip = kernel.importStep(await exported.blob.text());
        const expectedStep = kernel.importStep(await referenceExport.blob.text());
        expect(kernel.isValid(roundtrip)).toBe(true);
        expect(kernel.getSubShapes(roundtrip, "solid")).toHaveLength(1);
        expect(kernel.getVolume(roundtrip)).toBeGreaterThan(0);
        expect(Math.abs(kernel.getVolume(kernel.cut(roundtrip, expectedStep)))).toBeLessThan(1e-5);
        expect(Math.abs(kernel.getVolume(kernel.cut(expectedStep, roundtrip)))).toBeLessThan(1e-5);
      }
    } finally { kernel.releaseSince(mark); }
  });

  it("resizes an independent through hole while preserving a chamfer", async () => {
    const mark = kernel.checkpoint();
    try {
      const edgeAtCorner = (solid: ShapeHandle) => {
        const edge = kernel.getSubShapes(solid, "edge").find((candidate) => {
          const bounds = kernel.getBoundingBox(candidate, false);
          return Math.abs(bounds.xmax) < 1e-6 && Math.abs(bounds.zmax) < 1e-6;
        });
        if (!edge) throw new Error("Missing chamfer edge.");
        return edge;
      };
      const base = kernel.makeBox(40, 30, 20);
      const chamfered = kernel.chamfer(base, [edgeAtCorner(base)], 2);
      const source = kernel.cut(chamfered, kernel.translate(kernel.makeCylinder(2, 22), 8, 15, -1));
      const imported = await importedShapeFromStep("chamfer-hole.step", new TextEncoder().encode(kernel.exportStep(source)).buffer);
      const normalized = kernel.importStep(imported.importedMesh!.brepStep!);
      const face = kernel.getSubShapes(normalized, "face").find((candidate) => kernel.surfaceType(candidate) === "cylinder");
      if (!face) throw new Error("Missing through-hole face.");
      const picked = pickRenderedTriangle(imported, face);
      const selection = { shapeId: imported.id, axis: "x" as const, side: 1 as const, pointLocal: picked.point, normalLocal: picked.normal };
      const snapshot = structuredClone(imported);
      expect((await resizeImportedBoxHole(imported, selection, Math.min(imported.width, imported.depth, imported.height) / 50)).ok).toBe(true);
      expect(await resizeImportedBoxHole(imported, selection, 7)).toMatchObject({ ok: false });
      expect(imported).toEqual(snapshot);
      for (const radius of [3, 1.5]) {
        const result = await resizeImportedBoxHole(imported, selection, radius);
        if (!result.ok) throw new Error(result.reason);
        const rawBox = kernel.makeBox(40, 30, 20);
        const bored = kernel.cut(rawBox, kernel.translate(kernel.makeCylinder(radius, 22), 8, 15, -1));
        const boredSolid = kernel.getSubShapes(bored, "solid")[0];
        const reference = kernel.chamfer(boredSolid, [edgeAtCorner(boredSolid)], 2);
        const expectedShape = await importedShapeFromStep("reference.step", new TextEncoder().encode(kernel.exportStep(reference)).buffer);
        const expected = kernel.importStep(expectedShape.importedMesh!.brepStep!);
        const actual = kernel.importStep(result.shape.importedMesh!.brepStep!);
        expect(kernel.isValid(actual)).toBe(true);
        expect(kernel.getSubShapes(actual, "solid")).toHaveLength(1);
        expect(kernel.getVolume(actual)).toBeGreaterThan(0);
        expect(Math.abs(kernel.getVolume(kernel.cut(actual, expected)))).toBeLessThan(1e-5);
        expect(Math.abs(kernel.getVolume(kernel.cut(expected, actual)))).toBeLessThan(1e-5);
        expect(imported).toEqual(snapshot);
        const project = await exportLylProject({
          projectId: "chamfer-hole", projectName: "Chamfer and hole",
          createdAt: 1_700_000_000_000, modifiedAt: 1_700_000_100_000,
          shapes: [result.shape], history: [editorHistoryEntry([imported], []), editorHistoryEntry([result.shape], [])],
          historyIndex: 1, assets: [], workspace: DEFAULT_WORKPLANE_WORKSPACE,
          snapGrid: DEFAULT_SNAP_GRID, placementElevation: 0,
        });
        const restored = await importLylProject(project);
        for (const [index, referenceBody] of [[0, normalized], [1, expected]] as const) {
          const step = historyStateAt(restored.history, index)?.shapes[0].importedMesh?.brepStep;
          if (!step) throw new Error("Missing project history STEP geometry.");
          const restoredBody = kernel.importStep(step);
          expect(kernel.isValid(restoredBody)).toBe(true);
          expect(kernel.getSubShapes(restoredBody, "solid")).toHaveLength(1);
          expect(kernel.getVolume(restoredBody)).toBeGreaterThan(0);
          expect(Math.abs(kernel.getVolume(kernel.cut(restoredBody, referenceBody)))).toBeLessThan(1e-5);
          expect(Math.abs(kernel.getVolume(kernel.cut(referenceBody, restoredBody)))).toBeLessThan(1e-5);
        }
        const exported = await exportShapesToStep(restored.shapes);
        const referenceExport = await exportShapesToStep([expectedShape]);
        expect(exported.skipped).toEqual([]);
        expect(referenceExport.skipped).toEqual([]);
        const roundtrip = kernel.importStep(await exported.blob.text());
        const expectedStep = kernel.importStep(await referenceExport.blob.text());
        expect(kernel.isValid(roundtrip)).toBe(true);
        expect(kernel.getSubShapes(roundtrip, "solid")).toHaveLength(1);
        expect(kernel.getVolume(roundtrip)).toBeGreaterThan(0);
        expect(Math.abs(kernel.getVolume(kernel.cut(roundtrip, expectedStep)))).toBeLessThan(1e-5);
        expect(Math.abs(kernel.getVolume(kernel.cut(expectedStep, roundtrip)))).toBeLessThan(1e-5);
      }
    } finally { kernel.releaseSince(mark); }
  });

  it("refuses a through-hole edit alongside an unsupported blind hole", async () => {
    const mark = kernel.checkpoint();
    try {
      const base = kernel.makeBox(40, 30, 20);
      const other = kernel.cut(base, kernel.translate(kernel.makeCylinder(1, 6), 12, 8, 15));
      const source = kernel.cut(other, kernel.translate(kernel.makeCylinder(2, 22), 25, 15, -1));
      const imported = await importedShapeFromStep("blind-hole.step", new TextEncoder().encode(kernel.exportStep(source)).buffer);
      const solid = kernel.importStep(imported.importedMesh!.brepStep!);
      const face = kernel.getSubShapes(solid, "face").find((candidate) => {
        const surface = kernel.surfaceData(candidate);
        return surface.kind === "cylinder" && Math.abs(surface.radius - 2) < 1e-6;
      });
      if (!face) throw new Error("Missing through-hole face.");
      const picked = pickRenderedTriangle(imported, face);
      const selection = { shapeId: imported.id, axis: "x" as const, side: 1 as const, pointLocal: picked.point, normalLocal: picked.normal };
      const snapshot = structuredClone(imported);
      expect(await resizeImportedBoxHole(imported, selection, 3)).toMatchObject({ ok: false });
      expect(imported).toEqual(snapshot);
      const after = kernel.importStep(imported.importedMesh!.brepStep!);
      expect(kernel.isValid(after)).toBe(true);
      expect(Math.abs(kernel.getVolume(kernel.cut(solid, after)))).toBeLessThan(1e-5);
      expect(Math.abs(kernel.getVolume(kernel.cut(after, solid)))).toBeLessThan(1e-5);
    } finally { kernel.releaseSince(mark); }
  });

  it("recognizes a curved face picked on a coarser tessellation", async () => {
    const raw = kernel.makeBox(100, 60, 40);
    const drill = kernel.translate(kernel.makeCylinder(5, 42), 50, 30, -1);
    const imported = await importedShapeFromStep("coarse-hole.step", new TextEncoder().encode(kernel.exportStep(kernel.cut(raw, drill))).buffer);
    const solid = kernel.importStep(imported.importedMesh!.brepStep!);
    const curved = kernel.getSubShapes(solid, "face").find((face) => kernel.surfaceType(face) === "cylinder")!;
    const bounds = kernel.uvBounds(curved);
    const u = (bounds.uMin + bounds.uMax) / 2, v = (bounds.vMin + bounds.vMax) / 2;
    const point = kernel.pointOnSurface(curved, u, v);
    const normal = kernel.surfaceNormal(curved, u, v);
    const selection = {
      shapeId: imported.id, axis: "x" as const, side: 1 as const,
      pointLocal: [point.x + normal.x * 0.03, point.y + normal.y * 0.03, point.z + normal.z * 0.03] as [number, number, number],
      normalLocal: [normal.x, normal.y, normal.z] as [number, number, number],
    };
    const result = await resizeImportedBoxHole(imported, selection, 4);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.sourceCylinder?.radius).toBeCloseTo(5, 5);
  });

  it("edits a selected STEP pocket bottom and preserves it in project history", async () => {
    const raw = kernel.makeBox(40, 30, 20);
    const tool = kernel.translate(kernel.makeBox(10, 8, 6), 12, 10, 15);
    const source = kernel.cut(raw, tool);
    const imported = await importedShapeFromStep("pocket.step", new TextEncoder().encode(kernel.exportStep(source)).buffer);
    const solid = kernel.importStep(imported.importedMesh!.brepStep!);
    const face = kernel.getSubShapes(solid, "face").find((candidate) => Math.abs(kernel.getSurfaceArea(candidate) - 80) < 1e-6)!;
    const point = kernel.getSurfaceCenterOfMass(face);
    const uv = kernel.uvFromPoint(face, point);
    const normal = kernel.surfaceNormal(face, uv.u, uv.v);
    const selection = {
      shapeId: imported.id, axis: "y" as const, side: 1 as const,
      pointLocal: [point.x, point.y, point.z] as [number, number, number],
      normalLocal: [normal.x, normal.y, normal.z] as [number, number, number],
    };
    expect(await resizeImportedBoxChamfer(imported, selection, 1)).toMatchObject({ ok: false });
    const result = await resizeImportedBoxPocket(imported, selection, 8);
    if (!result.ok) throw new Error(result.reason);
    expect(result.sourceFeatureSize).toBeCloseTo(5, 5);
    const changed = kernel.importStep(result.shape.importedMesh!.brepStep!);
    expect(kernel.isValid(changed)).toBe(true);
    expect(kernel.getVolume(changed)).toBeCloseTo(24000 - 80 * 8, 4);
    const changedFace = kernel.getSubShapes(changed, "face").find((candidate) => {
      if (Math.abs(kernel.getSurfaceArea(candidate) - 80) > 1e-6) return false;
      const bounds = kernel.uvBounds(candidate);
      const candidateNormal = kernel.surfaceNormal(candidate, (bounds.uMin + bounds.uMax) / 2, (bounds.vMin + bounds.vMax) / 2);
      return candidateNormal.x * normal.x + candidateNormal.y * normal.y + candidateNormal.z * normal.z > 0.999;
    })!;
    const changedPoint = kernel.getSurfaceCenterOfMass(changedFace);
    const changedUv = kernel.uvFromPoint(changedFace, changedPoint);
    const changedNormal = kernel.surfaceNormal(changedFace, changedUv.u, changedUv.v);
    const repeated = await resizeImportedBoxPocket(result.shape, {
      ...selection,
      pointLocal: [changedPoint.x, changedPoint.y, changedPoint.z],
      normalLocal: [changedNormal.x, changedNormal.y, changedNormal.z],
    }, 3);
    if (!repeated.ok) throw new Error(repeated.reason);
    expect(repeated.sourceFeatureSize).toBeCloseTo(8, 5);
    expect(kernel.getVolume(kernel.importStep(repeated.shape.importedMesh!.brepStep!))).toBeCloseTo(24000 - 80 * 3, 4);
    expect(await resizeImportedBoxPocket(imported, { ...selection, pointLocal: [1000, 1000, 1000] }, 8)).toMatchObject({ ok: false });
    const history = [editorHistoryEntry([imported], []), editorHistoryEntry([result.shape], [])];
    const project = await exportLylProject({
      projectId: "direct-pocket", projectName: "Direct pocket",
      createdAt: 1_700_000_000_000, modifiedAt: 1_700_000_100_000,
      shapes: [result.shape], history, historyIndex: 1, assets: [],
      workspace: DEFAULT_WORKPLANE_WORKSPACE, snapGrid: DEFAULT_SNAP_GRID, placementElevation: 0,
    });
    const restored = await importLylProject(project);
    expect(historyStateAt(restored.history, 0)?.shapes[0].importedMesh?.brepStep).toBe(imported.importedMesh!.brepStep);
    expect(historyStateAt(restored.history, 1)?.shapes[0].importedMesh?.brepStep).toBe(result.shape.importedMesh!.brepStep);
    const exported = await exportShapesToStep(restored.shapes);
    expect(exported.skipped).toEqual([]);
    expect(kernel.getVolume(kernel.importStep(await exported.blob.text()))).toBeCloseTo(24000 - 80 * 8, 4);
  });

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

  it("pulls a planar end face on an imported cylinder in either direction", async () => {
    const mark = kernel.checkpoint();
    try {
      const sourceStep = kernel.exportStep(kernel.makeCylinder(20, 40));
      const source = await importedShapeFromStep("Acceptance cylinder.step", new TextEncoder().encode(sourceStep).buffer);
      if (!source.importedMesh?.brepStep) throw new Error("The imported cylinder has no exact B-Rep.");

      const importedSolid = kernel.importStep(source.importedMesh.brepStep);
      const topFace = kernel.getSubShapes(importedSolid, "face")
        .filter((face) => kernel.surfaceType(face) === "plane")
        .sort((a, b) => kernel.getSurfaceCenterOfMass(a).y - kernel.getSurfaceCenterOfMass(b).y)
        .at(-1);
      if (!topFace) throw new Error("The imported cylinder has no planar end face.");
      const point = kernel.getSurfaceCenterOfMass(topFace);
      const uv = kernel.uvFromPoint(topFace, point);
      const normal = kernel.surfaceNormal(topFace, uv.u, uv.v);
      expect(normal.y).toBeGreaterThan(0.99);

      let pulledOut: WorkplaneShape | null = null;
      for (const distance of [10, -10]) {
        const moved = await moveImportedPlanarFace(source, {
          shapeId: source.id,
          axis: "y",
          side: 1,
          pointLocal: [point.x, point.y, point.z],
          normalLocal: [normal.x, normal.y, normal.z],
        }, distance);
        if (!moved.ok) throw new Error(moved.reason);
        if (!moved.shape.importedMesh?.brepStep) throw new Error("The pulled cylinder has no exact B-Rep.");

        const actual = kernel.importStep(moved.shape.importedMesh.brepStep);
        const actualSolids = kernel.isSolid(actual) ? [actual] : kernel.getSubShapes(actual, "solid");
        const expected = kernel.rotate(kernel.makeCylinder(20, 40 + distance), {
          point: { x: 0, y: 0, z: 0 },
          direction: { x: 1, y: 0, z: 0 },
        }, -Math.PI / 2);
        expect(actualSolids).toHaveLength(1);
        expect(kernel.isValid(actualSolids[0])).toBe(true);
        expect(kernel.getVolume(actualSolids[0])).toBeGreaterThan(0);
        const bounds = kernel.getBoundingBox(actualSolids[0], false);
        expect(bounds.ymax - bounds.ymin).toBeCloseTo(40 + distance, 6);
        expect(Math.abs(kernel.getVolume(kernel.cut(actualSolids[0], expected)))).toBeLessThan(1e-5);
        expect(Math.abs(kernel.getVolume(kernel.cut(expected, actualSolids[0])))).toBeLessThan(1e-5);
        if (distance > 0) pulledOut = moved.shape;
      }

      if (!pulledOut) throw new Error("The cylinder was not pulled outward.");
      const history = [
        editorHistoryEntry([source], []),
        editorHistoryEntry([pulledOut], []),
      ];
      const project = await exportLylProject({
        projectId: "direct-modeling-cylinder-pull",
        projectName: "Direct modeling cylinder pull",
        createdAt: 1_700_000_000_000,
        modifiedAt: 1_700_000_100_000,
        shapes: [pulledOut],
        history,
        historyIndex: 1,
        assets: [],
        workspace: DEFAULT_WORKPLANE_WORKSPACE,
        snapGrid: DEFAULT_SNAP_GRID,
        placementElevation: 0,
      });
      const restored = await importLylProject(project);
      const restoredBefore = historyStateAt(restored.history, 0)?.shapes[0];
      const restoredAfter = historyStateAt(restored.history, 1)?.shapes[0];
      if (!restoredBefore || !restoredAfter) throw new Error("The cylinder pull history did not survive project import.");
      const verifySavedCylinder = (shape: WorkplaneShape, savedBrepStep: string, height: number) => {
        const brepStep = shape.importedMesh?.brepStep;
        if (!brepStep) throw new Error("The restored cylinder has no exact B-Rep.");
        const actual = kernel.importStep(brepStep);
        const solids = kernel.isSolid(actual) ? [actual] : kernel.getSubShapes(actual, "solid");
        const saved = kernel.importStep(savedBrepStep);
        const savedSolids = kernel.isSolid(saved) ? [saved] : kernel.getSubShapes(saved, "solid");
        expect(solids).toHaveLength(1);
        expect(savedSolids).toHaveLength(1);
        expect(kernel.isValid(solids[0])).toBe(true);
        expect(shape.height).toBeCloseTo(height, 6);
        expect(Math.abs(kernel.getVolume(kernel.cut(solids[0], savedSolids[0])))).toBeLessThan(1e-5);
        expect(Math.abs(kernel.getVolume(kernel.cut(savedSolids[0], solids[0])))).toBeLessThan(1e-5);
      };
      verifySavedCylinder(restoredBefore, source.importedMesh.brepStep, 40);
      verifySavedCylinder(restoredAfter, pulledOut.importedMesh!.brepStep!, 50);

      const stepExport = await exportShapesToStep(restored.shapes);
      expect(stepExport.skipped).toEqual([]);
      expect(stepExport.exportedCount).toBe(1);
      const stepRoundTrip = await importedShapeFromStep("Pulled cylinder roundtrip.step", await stepExport.blob.arrayBuffer());
      if (!stepRoundTrip.importedMesh?.brepStep) throw new Error("The STEP roundtrip has no exact B-Rep.");
      verifySavedCylinder(stepRoundTrip, pulledOut.importedMesh!.brepStep!, 50);
    } finally {
      kernel.releaseSince(mark);
    }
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

    const selected = kernel.getSubShapes(solids[0], "face").find((candidate) => {
      const bounds = kernel.uvBounds(candidate);
      return kernel.surfaceNormal(candidate, (bounds.uMin + bounds.uMax) / 2, (bounds.vMin + bounds.vMax) / 2).x > 0.99;
    })!;
    const point = kernel.getSurfaceCenterOfMass(selected);
    const uv = kernel.uvFromPoint(selected, point);
    const normal = kernel.surfaceNormal(selected, uv.u, uv.v);
    const repeatedRotation = await rotateImportedPlanarFace(repeatedMove.shape, {
      shapeId: repeatedMove.shape.id,
      axis: "x",
      side: 1,
      pointLocal: [point.x, point.y, point.z],
      normalLocal: [normal.x, normal.y, normal.z],
    }, -3);
    expect(repeatedRotation.ok).toBe(true);
    if (!repeatedRotation.ok) return;
    expect(repeatedRotation.shape.cadBrep).toBeTruthy();
    const repeatedSolid = kernel.fromBREP(repeatedRotation.shape.cadBrep!);
    const repeatedSolids = kernel.isSolid(repeatedSolid) ? [repeatedSolid] : kernel.getSubShapes(repeatedSolid, "solid");
    expect(repeatedSolids).toHaveLength(1);
    expect(kernel.isValid(repeatedSolids[0])).toBe(true);
    expect(kernel.getVolume(repeatedSolids[0])).toBeGreaterThan(0);

    const rotatedPrimitive = await rotateImportedPlanarFace({ ...box, rotation: 30 }, {
      shapeId: box.id, axis: "x", side: 1,
    }, 5);
    if (!rotatedPrimitive.ok) throw new Error(rotatedPrimitive.reason);
    expect(rotatedPrimitive.shape.cadBrepFrame).toMatchObject({
      x: rotatedPrimitive.shape.x,
      z: rotatedPrimitive.shape.z,
      elevation: rotatedPrimitive.shape.elevation,
    });
  });
});
