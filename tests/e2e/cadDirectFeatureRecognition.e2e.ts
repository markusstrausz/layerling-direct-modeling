import { beforeAll, describe, expect, it, vi } from "vitest";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { OcctKernel, type ShapeHandle } from "occt-wasm";
import { recognizeBoxHoles, recognizeBoxThroughHoles } from "@/lib/cadDirectFeatureRecognition";

let cad: OcctKernel;
beforeAll(async () => {
  cad = await OcctKernel.init({ wasm: join(dirname(fileURLToPath(import.meta.resolve("occt-wasm"))), "occt-wasm.wasm") });
});

describe("conservative blind-hole recognition", () => {
  function mixedHoles(order: number[]): ShapeHandle {
    let body = cad.makeBox(50, 30, 20);
    const cutters = [
      { x: 10, y: 10, radius: 2, z: -1, height: 22 },
      { x: 25, y: 15, radius: 3, z: 12, height: 9 },
      { x: 40, y: 20, radius: 2.5, z: -1, height: 7 },
    ];
    for (const index of order) {
      const cutter = cutters[index];
      body = cad.cut(body, cad.translate(cad.makeCylinder(cutter.radius, cutter.height), cutter.x, cutter.y, cutter.z));
    }
    return body;
  }

  it("recognizes independent through and blind holes from both sides after STEP import", () => {
    const topologyOrders: number[][] = [];
    for (const order of [[0, 1, 2], [2, 1, 0]]) {
      const mark = cad.checkpoint();
      try {
        const source = cad.importStep(cad.exportStep(mixedHoles(order)));
        const getSubShapes = cad.getSubShapes.bind(cad);
        const reversed = order[0] === 2
          ? vi.spyOn(cad, "getSubShapes").mockImplementation((shape, type) => {
            const subShapes = getSubShapes(shape, type);
            return type === "face" ? subShapes.reverse() : subShapes;
          })
          : null;
        let result;
        try {
          result = recognizeBoxHoles(cad, source);
        } finally {
          reversed?.mockRestore();
        }
        expect(result.ok).toBe(true);
        if (!result.ok) throw new Error(result.reason);
        topologyOrders.push(result.holes.map((hole) => Math.round(hole.center.x)));
        const holes = [...result.holes].sort((a, b) => a.center.x - b.center.x);
        expect(holes.map((hole) => hole.kind)).toEqual(["through-hole", "blind-hole", "blind-hole"]);
        expect(holes.map((hole) => hole.depth)).toEqual([20, 8, 6]);
        expect(holes.map((hole) => hole.radius)).toEqual([2, 3, 2.5]);
        const upper = holes[1];
        const lower = holes[2];
        if (upper.kind !== "blind-hole" || lower.kind !== "blind-hole") throw new Error("Missing blind holes");
        expect(upper.opening).toBe("top");
        expect(lower.opening).toBe("bottom");
        expect(cad.getBoundingBox(upper.bottomFace, false).zmin).toBeCloseTo(12, 6);
        expect(cad.getBoundingBox(lower.bottomFace, false).zmin).toBeCloseTo(6, 6);
        expect(cad.getSurfaceArea(upper.bottomFace)).toBeCloseTo(Math.PI * 9, 6);
        expect(cad.getSurfaceArea(lower.bottomFace)).toBeCloseTo(Math.PI * 6.25, 6);
        const reference = mixedHoles([1, 0, 2]);
        expect(cad.isValid(source)).toBe(true);
        expect(cad.getSubShapes(source, "solid")).toHaveLength(1);
        expect(cad.getVolume(source)).toBeGreaterThan(0);
        expect(Math.abs(cad.getVolume(cad.cut(source, reference)))).toBeLessThan(1e-5);
        expect(Math.abs(cad.getVolume(cad.cut(reference, source)))).toBeLessThan(1e-5);
        const throughOnly = recognizeBoxThroughHoles(cad, source);
        expect(throughOnly.ok).toBe(false);
      } finally {
        cad.releaseSince(mark);
      }
    }
    expect(topologyOrders[0]).not.toEqual(topologyOrders[1]);
  });

  it("recognizes the same holes on a translated STEP body", () => {
    const mark = cad.checkpoint();
    try {
      const source = cad.importStep(cad.exportStep(cad.translate(mixedHoles([0, 1, 2]), 7, -11, 5)));
      const result = recognizeBoxHoles(cad, source);
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error(result.reason);
      const holes = [...result.holes].sort((a, b) => a.center.x - b.center.x);
      expect(holes.map((hole) => hole.kind)).toEqual(["through-hole", "blind-hole", "blind-hole"]);
      expect(holes.map((hole) => hole.center.x)).toEqual([17, 32, 47]);
      expect(holes.map((hole) => hole.center.y)).toEqual([-1, 4, 9]);
      expect(holes.map((hole) => hole.center.z)).toEqual([5, 17, 5]);
      expect(holes.map((hole) => hole.depth)).toEqual([20, 8, 6]);
      const reference = cad.translate(mixedHoles([1, 0, 2]), 7, -11, 5);
      expect(cad.isValid(source)).toBe(true);
      expect(cad.getVolume(source)).toBeGreaterThan(0);
      expect(Math.abs(cad.getVolume(cad.cut(source, reference)))).toBeLessThan(1e-5);
      expect(Math.abs(cad.getVolume(cad.cut(reference, source)))).toBeLessThan(1e-5);
    } finally {
      cad.releaseSince(mark);
    }
  });

  it("recognizes both blind-hole openings on a translated Y-axis STEP body", () => {
    const mark = cad.checkpoint();
    try {
      const axis = { point: { x: 0, y: 0, z: 0 }, direction: { x: 1, y: 0, z: 0 } };
      const source = cad.importStep(cad.exportStep(cad.translate(cad.rotate(mixedHoles([0, 1, 2]), axis, -Math.PI / 2), 7, 11, 45)));
      const result = recognizeBoxHoles(cad, source);
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error(result.reason);
      const holes = [...result.holes].sort((a, b) => a.radius - b.radius);
      expect(holes.map((hole) => hole.kind)).toEqual(["through-hole", "blind-hole", "blind-hole"]);
      for (const hole of holes) expect(Math.abs(hole.axis.y)).toBeCloseTo(1, 8);
      const lower = holes[1];
      const upper = holes[2];
      if (lower.kind !== "blind-hole" || upper.kind !== "blind-hole") throw new Error("Missing blind holes");
      expect(lower.opening).toBe("bottom");
      expect(lower.depth).toBeCloseTo(6, 6);
      expect(lower.center.y).toBeCloseTo(11, 6);
      expect(cad.getBoundingBox(lower.bottomFace, false).ymin).toBeCloseTo(17, 6);
      expect(upper.opening).toBe("top");
      expect(upper.depth).toBeCloseTo(8, 6);
      expect(upper.center.y).toBeCloseTo(23, 6);
      expect(cad.getBoundingBox(upper.bottomFace, false).ymin).toBeCloseTo(23, 6);
      const reference = cad.translate(cad.rotate(mixedHoles([2, 0, 1]), axis, -Math.PI / 2), 7, 11, 45);
      expect(cad.isValid(source)).toBe(true);
      expect(cad.getVolume(source)).toBeGreaterThan(0);
      expect(Math.abs(cad.getVolume(cad.cut(source, reference)))).toBeLessThan(1e-5);
      expect(Math.abs(cad.getVolume(cad.cut(reference, source)))).toBeLessThan(1e-5);
    } finally {
      cad.releaseSince(mark);
    }
  });

  it("recognizes independent X-axis through and blind holes on a translated STEP body", () => {
    const turnToX = { point: { x: 0, y: 0, z: 0 }, direction: { x: 0, y: 1, z: 0 } };
    for (const order of [[0, 1, 2], [2, 1, 0]]) {
      const mark = cad.checkpoint();
      try {
        const source = cad.importStep(cad.exportStep(cad.translate(
          cad.rotate(mixedHoles(order), turnToX, Math.PI / 2), 7, -11, 55,
        )));
        const subShapes = cad.getSubShapes.bind(cad);
        const reversed = order[0] === 2 ? vi.spyOn(cad, "getSubShapes").mockImplementation((shape, type) => {
          const found = subShapes(shape, type);
          return type === "face" ? found.reverse() : found;
        }) : null;
        let result;
        try {
          result = recognizeBoxHoles(cad, source);
        } finally {
          reversed?.mockRestore();
        }
        expect(result.ok).toBe(true);
        if (!result.ok) throw new Error(result.reason);
        const holes = [...result.holes].sort((a, b) => a.radius - b.radius);
        expect(holes.map((hole) => hole.kind)).toEqual(["through-hole", "blind-hole", "blind-hole"]);
        expect(holes.map((hole) => hole.depth)).toEqual([20, 6, 8]);
        for (const hole of holes) {
          expect(Math.abs(hole.axis.x)).toBeCloseTo(1, 8);
          expect(cad.surfaceType(hole.face)).toBe("cylinder");
          expect(hole.boundaryEdges.map((edge) => cad.curveType(edge))).toEqual(["circle", "circle"]);
        }
        expect(holes[0].center.x).toBeCloseTo(7, 6);
        expect(holes[0].center.y).toBeCloseTo(-1, 6);
        expect(holes[0].center.z).toBeCloseTo(45, 6);
        const lower = holes[1];
        const upper = holes[2];
        if (lower.kind !== "blind-hole" || upper.kind !== "blind-hole") throw new Error("Missing blind holes");
        expect(lower.opening).toBe("bottom");
        expect(lower.center.x).toBeCloseTo(7, 6);
        expect(lower.center.y).toBeCloseTo(9, 6);
        expect(lower.center.z).toBeCloseTo(15, 6);
        expect(cad.getBoundingBox(lower.bottomFace, false).xmin).toBeCloseTo(13, 6);
        expect(upper.opening).toBe("top");
        expect(upper.center.x).toBeCloseTo(19, 6);
        expect(upper.center.y).toBeCloseTo(4, 6);
        expect(upper.center.z).toBeCloseTo(30, 6);
        expect(cad.getBoundingBox(upper.bottomFace, false).xmin).toBeCloseTo(19, 6);
        expect(cad.getSurfaceArea(lower.bottomFace)).toBeCloseTo(Math.PI * 2.5 ** 2, 6);
        expect(cad.getSurfaceArea(upper.bottomFace)).toBeCloseTo(Math.PI * 3 ** 2, 6);

        let reference = cad.translate(cad.makeBox(20, 30, 50), 7, -11, 5);
        for (const hole of [
          { radius: 3, length: 9, x: 19, y: 4, z: 30 },
          { radius: 2, length: 22, x: 6, y: -1, z: 45 },
          { radius: 2.5, length: 7, x: 6, y: 9, z: 15 },
        ]) {
          const cutter = cad.rotate(cad.makeCylinder(hole.radius, hole.length), turnToX, Math.PI / 2);
          reference = cad.cut(reference, cad.translate(cutter, hole.x, hole.y, hole.z));
        }
        expect(cad.isValid(reference)).toBe(true);
        expect(cad.isValid(source)).toBe(true);
        expect(cad.getSubShapes(source, "solid")).toHaveLength(1);
        expect(cad.getVolume(source)).toBeGreaterThan(0);
        expect(Math.abs(cad.getVolume(cad.cut(source, reference)))).toBeLessThan(1e-5);
        expect(Math.abs(cad.getVolume(cad.cut(reference, source)))).toBeLessThan(1e-5);
        expect(recognizeBoxThroughHoles(cad, source).ok).toBe(false);
      } finally {
        cad.releaseSince(mark);
      }
    }
  });

  it("recognizes both blind openings with reversed X-axis construction", () => {
    const mark = cad.checkpoint();
    try {
      const turnToX = { point: { x: 0, y: 0, z: 0 }, direction: { x: 0, y: 1, z: 0 } };
      const source = cad.importStep(cad.exportStep(cad.translate(
        cad.rotate(mixedHoles([1, 0, 2]), turnToX, -Math.PI / 2), 30, -11, 5,
      )));
      const result = recognizeBoxHoles(cad, source);
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error(result.reason);
      const holes = [...result.holes].sort((a, b) => a.radius - b.radius);
      const upper = holes[1];
      const lower = holes[2];
      if (upper.kind !== "blind-hole" || lower.kind !== "blind-hole") throw new Error("Missing blind holes");
      expect(upper.opening).toBe("top");
      expect(upper.center.x).toBeCloseTo(24, 6);
      expect(cad.getBoundingBox(upper.bottomFace, false).xmin).toBeCloseTo(24, 6);
      expect(lower.opening).toBe("bottom");
      expect(lower.center.x).toBeCloseTo(10, 6);
      expect(cad.getBoundingBox(lower.bottomFace, false).xmin).toBeCloseTo(18, 6);
      let reference = cad.translate(cad.makeBox(20, 30, 50), 10, -11, 5);
      for (const hole of [
        { radius: 2, length: 22, x: 9, y: -1, z: 15 },
        { radius: 3, length: 9, x: 9, y: 4, z: 30 },
        { radius: 2.5, length: 7, x: 24, y: 9, z: 45 },
      ]) {
        const cutter = cad.rotate(cad.makeCylinder(hole.radius, hole.length), turnToX, Math.PI / 2);
        reference = cad.cut(reference, cad.translate(cutter, hole.x, hole.y, hole.z));
      }
      expect(cad.isValid(source)).toBe(true);
      expect(cad.isValid(reference)).toBe(true);
      expect(cad.getSubShapes(source, "solid")).toHaveLength(1);
      expect(cad.getVolume(source)).toBeGreaterThan(0);
      expect(Math.abs(cad.getVolume(cad.cut(source, reference)))).toBeLessThan(1e-5);
      expect(Math.abs(cad.getVolume(cad.cut(reference, source)))).toBeLessThan(1e-5);
    } finally {
      cad.releaseSince(mark);
    }
  });

  it("rejects ambiguous X-axis holes and mixed axes without changing the source", () => {
    const mark = cad.checkpoint();
    try {
      const turnToX = { point: { x: 0, y: 0, z: 0 }, direction: { x: 0, y: 1, z: 0 } };
      const cutter = (radius: number, length: number, x: number, y: number, z: number) =>
        cad.translate(cad.rotate(cad.makeCylinder(radius, length), turnToX, Math.PI / 2), x, y, z);
      const box = cad.makeBox(20, 30, 50);
      const through = cad.cut(box, cutter(2, 22, -1, 10, 10));
      const counterbore = cad.cut(through, cutter(4, 5, 16, 10, 10));
      const upperBlind = cad.cut(box, cutter(3, 5, 16, 15, 25));
      const oppositeBlind = cad.cut(upperBlind, cutter(3, 5, -1, 15, 25));
      const breakout = cad.cut(box, cutter(3, 22, -1, 1, 25));
      const mixedAxes = cad.cut(through, cad.translate(cad.makeCylinder(2, 52), 15, 25, -1));
      const tilted = cad.rotate(through, {
        point: { x: 0, y: 0, z: 0 }, direction: { x: 0, y: 0, z: 1 },
      }, Math.PI / 12);
      for (const source of [counterbore, oppositeBlind, breakout, mixedAxes, tilted]) {
        const snapshot = cad.importStep(cad.exportStep(source));
        const result = recognizeBoxHoles(cad, source);
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.reason.length).toBeGreaterThan(0);
        expect(cad.isValid(source)).toBe(true);
        expect(cad.getVolume(source)).toBeGreaterThan(0);
        expect(Math.abs(cad.getVolume(cad.cut(source, snapshot)))).toBeLessThan(1e-5);
        expect(Math.abs(cad.getVolume(cad.cut(snapshot, source)))).toBeLessThan(1e-5);
      }
      expect(recognizeBoxHoles(cad, mixedAxes)).toEqual({ ok: false, reason: "Cylinders must have parallel axes." });
      expect(recognizeBoxHoles(cad, tilted)).toEqual({ ok: false, reason: "Only axis-aligned cylinders are supported." });
    } finally {
      cad.releaseSince(mark);
    }
  });

  it("rejects ambiguous feature layouts without modifying the source", () => {
    const mark = cad.checkpoint();
    try {
      const box = cad.makeBox(50, 30, 20);
      const through = cad.cut(box, cad.translate(cad.makeCylinder(2, 22), 25, 15, -1));
      const counterbore = cad.cut(through, cad.translate(cad.makeCylinder(4, 5), 25, 15, 16));
      const intersecting = cad.cut(through, cad.translate(cad.makeCylinder(3, 9), 28, 15, 12));
      const boss = cad.fuse(box, cad.translate(cad.makeCylinder(3, 5), 25, 15, 19));
      const cavity = cad.cut(box, cad.translate(cad.makeCylinder(3, 5), 25, 15, 5));
      const top = cad.cut(box, cad.translate(cad.makeCylinder(3, 5), 25, 15, 16));
      const oppositeBlind = cad.cut(top, cad.translate(cad.makeCylinder(3, 5), 25, 15, -1));
      for (const source of [counterbore, intersecting, boss, cavity, oppositeBlind]) {
        const snapshot = cad.importStep(cad.exportStep(source));
        const result = recognizeBoxHoles(cad, source);
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.reason.length).toBeGreaterThan(0);
        expect(cad.isValid(source)).toBe(true);
        expect(cad.getVolume(source)).toBeGreaterThan(0);
        expect(Math.abs(cad.getVolume(cad.cut(source, snapshot)))).toBeLessThan(1e-5);
        expect(Math.abs(cad.getVolume(cad.cut(snapshot, source)))).toBeLessThan(1e-5);
      }
    } finally {
      cad.releaseSince(mark);
    }
  });

  it("refuses a box with nonparallel holes", () => {
    const mark = cad.checkpoint();
    try {
      const box = cad.makeBox(50, 30, 20);
      const vertical = cad.cut(box, cad.translate(cad.makeCylinder(2, 22), 10, 10, -1));
      const cylinder = cad.rotate(cad.makeCylinder(2, 32), {
        point: { x: 0, y: 0, z: 0 }, direction: { x: 1, y: 0, z: 0 },
      }, -Math.PI / 2);
      const source = cad.cut(vertical, cad.translate(cylinder, 35, -1, 10));
      const result = recognizeBoxHoles(cad, source);
      expect(result).toEqual({ ok: false, reason: "Cylinders must have parallel axes." });
      expect(cad.isValid(source)).toBe(true);
    } finally {
      cad.releaseSince(mark);
    }
  });
});

const specifications = [
  { x: 10, y: 10, radius: 2 },
  { x: 25, y: 15, radius: 3 },
  { x: 40, y: 20, radius: 2.5 },
];

function drilledBox(order: number[]): ShapeHandle {
  let box = cad.makeBox(50, 30, 20);
  for (const index of order) {
    const hole = specifications[index];
    box = cad.cut(box, cad.translate(cad.makeCylinder(hole.radius, 22), hole.x, hole.y, -1));
  }
  return box;
}

describe("conservative multiple through-hole recognition", () => {
  it("recognizes X-axis through holes in both construction directions after STEP", () => {
    const turnToX = { point: { x: 0, y: 0, z: 0 }, direction: { x: 0, y: 1, z: 0 } };
    for (const angle of [-Math.PI / 2, Math.PI / 2]) {
      const mark = cad.checkpoint();
      try {
        const source = cad.importStep(cad.exportStep(cad.translate(cad.rotate(drilledBox([2, 0, 1]), turnToX, angle), 30, -11, 55)));
        const result = recognizeBoxThroughHoles(cad, source);
        expect(result.ok).toBe(true);
        if (!result.ok) throw new Error(result.reason);
        const holes = [...result.holes].sort((a, b) => a.radius - b.radius);
        expect(holes.map((hole) => hole.radius)).toEqual([2, 2.5, 3]);
        for (const hole of holes) {
          expect(Math.abs(hole.axis.x)).toBeCloseTo(1, 8);
          expect(hole.depth).toBeCloseTo(20, 6);
          expect(hole.center.x).toBeCloseTo(angle > 0 ? 30 : 10, 6);
        }
        const reference = cad.translate(cad.rotate(drilledBox([1, 2, 0]), turnToX, angle), 30, -11, 55);
        expect(cad.isValid(source)).toBe(true);
        expect(cad.getSubShapes(source, "solid")).toHaveLength(1);
        expect(cad.getVolume(source)).toBeGreaterThan(0);
        expect(Math.abs(cad.getVolume(cad.cut(source, reference)))).toBeLessThan(1e-5);
        expect(Math.abs(cad.getVolume(cad.cut(reference, source)))).toBeLessThan(1e-5);
      } finally {
        cad.releaseSince(mark);
      }
    }
  });

  it("recognizes each independent hole after STEP and differing construction order", () => {
    const topologyOrders: number[][] = [];
    for (const order of [[0, 1, 2], [2, 1, 0]]) {
      const mark = cad.checkpoint();
      try {
        const source = cad.importStep(cad.exportStep(drilledBox(order)));
        const originalVolume = cad.getVolume(source);
        const getSubShapes = cad.getSubShapes.bind(cad);
        const topology = order[0] === 2
          ? vi.spyOn(cad, "getSubShapes").mockImplementation((shape, type) => {
            const subShapes = getSubShapes(shape, type);
            return type === "face" ? subShapes.reverse() : subShapes;
          })
          : null;
        let result;
        try {
          result = recognizeBoxThroughHoles(cad, source);
        } finally {
          topology?.mockRestore();
        }
        expect(result.ok).toBe(true);
        if (!result.ok) throw new Error(result.reason);
        topologyOrders.push(result.holes.map((hole) => Math.round(hole.center.x)));
        const holes = [...result.holes].sort((a, b) => a.center.x - b.center.x);
        expect(holes).toHaveLength(3);
        for (const [index, hole] of holes.entries()) {
          expect(hole.kind).toBe("through-hole");
          expect(hole.center.x).toBeCloseTo(specifications[index].x, 6);
          expect(hole.center.y).toBeCloseTo(specifications[index].y, 6);
          expect(hole.radius).toBeCloseTo(specifications[index].radius, 6);
          expect(Math.abs(hole.axis.z)).toBeCloseTo(1, 8);
          expect(cad.surfaceType(hole.face)).toBe("cylinder");
          expect(hole.boundaryEdges.map((edge) => cad.curveType(edge))).toEqual(["circle", "circle"]);
        }
        const reference = drilledBox([1, 0, 2]);
        expect(cad.isValid(source)).toBe(true);
        expect(cad.getSubShapes(source, "solid")).toHaveLength(1);
        expect(originalVolume).toBeGreaterThan(0);
        expect(cad.getVolume(source)).toBeCloseTo(originalVolume, 6);
        expect(Math.abs(cad.getVolume(cad.cut(source, reference)))).toBeLessThan(1e-5);
        expect(Math.abs(cad.getVolume(cad.cut(reference, source)))).toBeLessThan(1e-5);
      } finally {
        cad.releaseSince(mark);
      }
    }
    expect(topologyOrders[0]).not.toEqual(topologyOrders[1]);
  });

  it("rejects blind, wall-breaking and non-box geometry without changing it", () => {
    const mark = cad.checkpoint();
    try {
      const box = cad.makeBox(50, 30, 20);
      const blind = cad.cut(box, cad.translate(cad.makeCylinder(2, 8), 10, 10, 13));
      const breakout = cad.cut(box, cad.translate(cad.makeCylinder(4, 22), 2, 10, -1));
      const cylinder = cad.makeCylinder(8, 20);
      for (const source of [blind, breakout, cylinder]) {
        const before = cad.getVolume(source);
        const snapshot = cad.importStep(cad.exportStep(source));
        const result = recognizeBoxThroughHoles(cad, source);
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.reason.length).toBeGreaterThan(0);
        expect(cad.isValid(source)).toBe(true);
        expect(cad.getVolume(source)).toBeCloseTo(before, 6);
        expect(Math.abs(cad.getVolume(cad.cut(source, snapshot)))).toBeLessThan(1e-5);
        expect(Math.abs(cad.getVolume(cad.cut(snapshot, source)))).toBeLessThan(1e-5);
      }
    } finally {
      cad.releaseSince(mark);
    }
  });

  it("rejects rotated box geometry rather than assuming an axis", () => {
    const mark = cad.checkpoint();
    try {
      const source = cad.rotate(drilledBox([0, 1, 2]), {
        point: { x: 0, y: 0, z: 0 },
        direction: { x: 1, y: 0, z: 0 },
      }, Math.PI / 6);
      const result = recognizeBoxThroughHoles(cad, source);
      expect(result).toEqual({ ok: false, reason: "Only axis-aligned cylinders are supported." });
    } finally {
      cad.releaseSince(mark);
    }
  });
});
