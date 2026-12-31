import { beforeAll, describe, expect, it, vi } from "vitest";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { OcctKernel, type ShapeHandle } from "occt-wasm";
import { resizeSingleBoxChamfer, resizeSingleBoxFillet, resizeSingleBoxThroughHole, resizeSingleBoxPocket, recognizeSingleBoxEdgeTreatment, recognizeSingleBoxPocket } from "@/lib/cadDirectBoxFeatures";
import { recognizeBoxFeatures } from "@/lib/cadDirectFeatureRecognition";

let cad: OcctKernel;
beforeAll(async () => {
  cad = await OcctKernel.init({ wasm: join(dirname(fileURLToPath(import.meta.resolve("occt-wasm"))), "occt-wasm.wasm") });
});

describe("history-free single box fillet", () => {
  function filletedBox(radius: number) {
    const box = cad.makeBox(40, 30, 20);
    const edge = cad.getSubShapes(box, "edge").find((candidate) => {
      const bounds = cad.getBoundingBox(candidate, false);
      return Math.abs(bounds.xmax) < 1e-6 && Math.abs(bounds.zmax) < 1e-6;
    })!;
    return cad.fillet(box, [edge], radius);
  }

  it("recognizes the fillet parameters and edges without changing the STEP body", () => {
    const mark = cad.checkpoint();
    try {
      const source = cad.importStep(cad.exportStep(filletedBox(2)));
      const face = cad.getSubShapes(source, "face").find((candidate) => cad.surfaceType(candidate) === "cylinder")!;
      const original = cad.importStep(cad.exportStep(source));
      const feature = recognizeSingleBoxEdgeTreatment(cad, source, face, "fillet");
      expect(feature.kind).toBe("fillet");
      expect(cad.isSame(feature.face, face)).toBe(true);
      expect(feature.size).toBeCloseTo(2, 6);
      expect(feature.boundaryEdges).toHaveLength(4);
      expect(feature.boundaryEdges.map((edge) => cad.curveType(edge)).sort()).toEqual(["circle", "circle", "line", "line"]);
      const recognition = recognizeBoxFeatures(cad, source);
      expect(recognition.ok).toBe(true);
      if (!recognition.ok) throw new Error(recognition.reason);
      expect(recognition.features.map((item) => item.kind)).toEqual(["fillet"]);
      expect(cad.isValid(source)).toBe(true);
      expect(Math.abs(cad.getVolume(cad.cut(source, original)))).toBeLessThan(1e-5);
      expect(Math.abs(cad.getVolume(cad.cut(original, source)))).toBeLessThan(1e-5);
      expect(() => recognizeSingleBoxEdgeTreatment(cad, source, face, "chamfer")).toThrow();
    } finally {
      cad.releaseSince(mark);
    }
  });

  it("recognizes a rotated STEP fillet with reversed face enumeration", () => {
    const mark = cad.checkpoint();
    try {
      const axis = { point: { x: 0, y: 0, z: 0 }, direction: { x: 1, y: 0, z: 0 } };
      const reference = cad.rotate(filletedBox(3), axis, Math.PI / 6);
      const source = cad.importStep(cad.exportStep(reference));
      const getSubShapes = cad.getSubShapes.bind(cad);
      const reverse = vi.spyOn(cad, "getSubShapes").mockImplementation((shape, type) => {
        const found = getSubShapes(shape, type);
        return type === "face" ? found.reverse() : found;
      });
      let recognition;
      try { recognition = recognizeBoxFeatures(cad, source); } finally { reverse.mockRestore(); }
      if (!recognition.ok) throw new Error(recognition.reason);
      const feature = recognition.features[0];
      expect(feature.kind).toBe("fillet");
      if (feature.kind !== "fillet") throw new Error("Missing fillet.");
      expect(feature.size).toBeCloseTo(3, 6);
      expect(cad.isValid(source)).toBe(true);
      expect(cad.getVolume(source)).toBeGreaterThan(0);
      expect(Math.abs(cad.getVolume(cad.cut(source, reference)))).toBeLessThan(1e-5);
      expect(Math.abs(cad.getVolume(cad.cut(reference, source)))).toBeLessThan(1e-5);
    } finally { cad.releaseSince(mark); }
  });

  it("recognizes an independent fillet and through/blind holes after STEP import", () => {
    const mark = cad.checkpoint();
    try {
      const withThrough = cad.cut(filletedBox(2), cad.translate(cad.makeCylinder(3, 22), 25, 15, -1));
      const source = cad.importStep(cad.exportStep(cad.cut(withThrough, cad.translate(cad.makeCylinder(2, 6), 12, 8, 15))));
      const original = cad.importStep(cad.exportStep(source));
      const boxCut = cad.cut(
        cad.cut(cad.makeBox(40, 30, 20), cad.translate(cad.makeCylinder(2, 6), 12, 8, 15)),
        cad.translate(cad.makeCylinder(3, 22), 25, 15, -1),
      );
      const box = cad.getSubShapes(boxCut, "solid")[0];
      const edge = cad.getSubShapes(box, "edge").find((candidate) => {
        const bounds = cad.getBoundingBox(candidate, false);
        return Math.abs(bounds.xmax) < 1e-6 && Math.abs(bounds.zmax) < 1e-6;
      })!;
      const reference = cad.fillet(box, [edge], 2);
      const result = recognizeBoxFeatures(cad, source);
      if (!result.ok) throw new Error(result.reason);
      expect(result.features.map((feature) => feature.kind).sort()).toEqual(["blind-hole", "fillet", "through-hole"]);
      const fillet = result.features.find((feature) => feature.kind === "fillet");
      if (!fillet || fillet.kind !== "fillet") throw new Error("Missing fillet.");
      expect(fillet.size).toBeCloseTo(2, 6);
      expect(cad.isValid(source)).toBe(true);
      expect(cad.getVolume(source)).toBeGreaterThan(0);
      expect(Math.abs(cad.getVolume(cad.cut(source, reference)))).toBeLessThan(1e-5);
      expect(Math.abs(cad.getVolume(cad.cut(reference, source)))).toBeLessThan(1e-5);
      expect(Math.abs(cad.getVolume(cad.cut(source, original)))).toBeLessThan(1e-5);
      expect(Math.abs(cad.getVolume(cad.cut(original, source)))).toBeLessThan(1e-5);
    } finally { cad.releaseSince(mark); }
  });

  it("refuses a hole intersecting a fillet without changing the source", () => {
    const mark = cad.checkpoint();
    try {
      const source = cad.cut(filletedBox(3), cad.translate(cad.makeCylinder(2, 22), 1.5, 15, -1));
      const original = cad.importStep(cad.exportStep(source));
      const result = recognizeBoxFeatures(cad, source);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reason).toBeTruthy();
      expect(cad.isValid(source)).toBe(true);
      expect(Math.abs(cad.getVolume(cad.cut(source, original)))).toBeLessThan(1e-5);
      expect(Math.abs(cad.getVolume(cad.cut(original, source)))).toBeLessThan(1e-5);
    } finally { cad.releaseSince(mark); }
  });

  for (const [before, after] of [[2, 4], [4, 1]]) {
    it(`changes a STEP fillet from ${before} mm to ${after} mm`, () => {
      const source = cad.importStep(cad.exportStep(filletedBox(before)));
      const face = cad.getSubShapes(source, "face").find((candidate) => cad.surfaceType(candidate) === "cylinder")!;
      const result = resizeSingleBoxFillet(cad, source, face, after);
      const expected = filletedBox(after);
      expect(cad.isValid(result)).toBe(true);
      expect(cad.getVolume(result)).toBeCloseTo(24000 - 30 * after * after * (1 - Math.PI / 4), 4);
      expect(Math.abs(cad.getVolume(cad.cut(result, expected)))).toBeLessThan(1e-5);
      expect(Math.abs(cad.getVolume(cad.cut(expected, result)))).toBeLessThan(1e-5);
      const roundTrip = cad.importStep(cad.exportStep(result));
      expect(cad.isValid(roundTrip)).toBe(true);
      expect(cad.getVolume(roundTrip)).toBeCloseTo(cad.getVolume(result), 4);
    });

  }

  it("refuses unsupported faces and invalid radii without changing the source", () => {
    const source = filletedBox(2);
    const volume = cad.getVolume(source);
    const faces = cad.getSubShapes(source, "face");
    const curved = faces.find((face) => cad.surfaceType(face) === "cylinder")!;
    const flat = faces.find((face) => cad.surfaceType(face) === "plane")!;
    expect(() => resizeSingleBoxFillet(cad, source, flat, 4)).toThrow();
    expect(() => resizeSingleBoxFillet(cad, source, curved, 0)).toThrow();
    expect(() => resizeSingleBoxFillet(cad, source, curved, 100)).toThrow();
    expect(cad.isValid(source)).toBe(true);
    expect(cad.getVolume(source)).toBeCloseTo(volume, 5);
  });
});

describe("history-free single through hole", () => {
  function boxWithHole(radius: number, depth = 22) {
    const box = cad.makeBox(40, 30, 20);
    const drill = cad.translate(cad.makeCylinder(radius, depth), 20, 15, -1);
    return cad.cut(box, drill);
  }
  function hole(solid: ShapeHandle) {
    return cad.getSubShapes(solid, "face").find((face) => cad.surfaceType(face) === "cylinder")!;
  }

  for (const [before, after] of [[2, 4], [4, 1]]) {
    it(`changes a STEP through-hole radius from ${before} mm to ${after} mm`, () => {
      const source = cad.importStep(cad.exportStep(boxWithHole(before)));
      const result = resizeSingleBoxThroughHole(cad, source, hole(source), after);
      const expected = boxWithHole(after);
      expect(cad.isValid(result)).toBe(true);
      expect(cad.getVolume(result)).toBeCloseTo(24000 - Math.PI * after * after * 20, 4);
      expect(Math.abs(cad.getVolume(cad.cut(result, expected)))).toBeLessThan(1e-5);
      expect(Math.abs(cad.getVolume(cad.cut(expected, result)))).toBeLessThan(1e-5);
      const roundTrip = cad.importStep(cad.exportStep(result));
      expect(cad.isValid(roundTrip)).toBe(true);
      expect(cad.getVolume(roundTrip)).toBeCloseTo(cad.getVolume(result), 4);
    });
  }

  it("refuses blind holes and wall-breaking radii without changing the source", () => {
    const blind = boxWithHole(2, 10);
    expect(() => resizeSingleBoxThroughHole(cad, blind, hole(blind), 4)).toThrow();
    const source = boxWithHole(2);
    const volume = cad.getVolume(source);
    expect(() => resizeSingleBoxThroughHole(cad, source, hole(source), 20)).toThrow();
    expect(cad.isValid(source)).toBe(true);
    expect(cad.getVolume(source)).toBeCloseTo(volume, 5);
  });

  it("preserves the position and orientation of a rotated through hole", () => {
    const axis = { point: { x: 0, y: 0, z: 0 }, direction: { x: 1, y: 0, z: 0 } };
    const source = cad.importStep(cad.exportStep(cad.rotate(boxWithHole(2), axis, Math.PI / 6)));
    const result = resizeSingleBoxThroughHole(cad, source, hole(source), 4);
    const expected = cad.rotate(boxWithHole(4), axis, Math.PI / 6);
    expect(cad.isValid(result)).toBe(true);
    expect(Math.abs(cad.getVolume(cad.cut(result, expected)))).toBeLessThan(1e-5);
    expect(Math.abs(cad.getVolume(cad.cut(expected, result)))).toBeLessThan(1e-5);
  });
});

describe("history-free rectangular box pocket", () => {
  function boxWithPocket(depth: number) {
    const box = cad.makeBox(40, 30, 20);
    const pocket = cad.translate(cad.makeBox(10, 8, depth + 1), 12, 10, 20 - depth);
    return cad.cut(box, pocket);
  }
  function bottom(solid: ShapeHandle, depth: number) {
    return cad.getSubShapes(solid, "face").find((face) => {
      const bounds = cad.getBoundingBox(face, false);
      return Math.abs(bounds.zmin - (20 - depth)) < 1e-6
        && Math.abs(bounds.zmax - (20 - depth)) < 1e-6
        && Math.abs(cad.getSurfaceArea(face) - 80) < 1e-6;
    })!;
  }
  it("recognizes a rectangular pocket after STEP import despite reversed face enumeration", () => {
    const mark = cad.checkpoint();
    try {
      const source = cad.importStep(cad.exportStep(boxWithPocket(5)));
      const face = bottom(source, 5);
      const original = cad.importStep(cad.exportStep(source));
      const getSubShapes = cad.getSubShapes.bind(cad);
      const reversed = vi.spyOn(cad, "getSubShapes").mockImplementation((shape, type) => {
        const found = getSubShapes(shape, type);
        return type === "face" ? found.reverse() : found;
      });
      let feature;
      let recognition;
      try {
        feature = recognizeSingleBoxPocket(cad, source, face);
        recognition = recognizeBoxFeatures(cad, source);
      } finally {
        reversed.mockRestore();
      }
      expect(feature.kind).toBe("pocket");
      expect(cad.isSame(feature.face, face)).toBe(true);
      expect(feature.depth).toBeCloseTo(5, 6);
      expect(feature.width).toBeCloseTo(8, 6);
      expect(feature.length).toBeCloseTo(10, 6);
      expect(feature.wallFaces).toHaveLength(4);
      expect(feature.boundaryEdges).toHaveLength(4);
      expect(feature.boundaryEdges.every((edge) => cad.curveType(edge) === "line")).toBe(true);
      expect(recognition.ok).toBe(true);
      if (!recognition.ok) throw new Error(recognition.reason);
      expect(recognition.features.map((item) => item.kind)).toEqual(["pocket"]);
      expect(cad.isValid(source)).toBe(true);
      expect(Math.abs(cad.getVolume(cad.cut(source, original)))).toBeLessThan(1e-5);
      expect(Math.abs(cad.getVolume(cad.cut(original, source)))).toBeLessThan(1e-5);
      const outside = cad.getSubShapes(source, "face").find((candidate) => cad.getSurfaceArea(candidate) > 500)!;
      expect(() => recognizeSingleBoxPocket(cad, source, outside)).toThrow();
    } finally {
      cad.releaseSince(mark);
    }
  });
  for (const [before, after] of [[5, 8], [8, 3]]) {
    it(`changes pocket depth from ${before} mm to ${after} mm after STEP import`, () => {
      const source = cad.importStep(cad.exportStep(boxWithPocket(before)));
      const result = resizeSingleBoxPocket(cad, source, bottom(source, before), after);
      const expected = boxWithPocket(after);
      expect(cad.isValid(result)).toBe(true);
      expect(cad.getVolume(result)).toBeCloseTo(24000 - 80 * after, 4);
      expect(Math.abs(cad.getVolume(cad.cut(result, expected)))).toBeLessThan(1e-5);
      expect(Math.abs(cad.getVolume(cad.cut(expected, result)))).toBeLessThan(1e-5);
      expect(cad.isValid(cad.importStep(cad.exportStep(result)))).toBe(true);
    });
  }
  it("refuses a through cut, an ordinary face and a zero depth", () => {
    const source = boxWithPocket(5);
    const selected = bottom(source, 5);
    const volume = cad.getVolume(source);
    expect(() => resizeSingleBoxPocket(cad, source, selected, 25)).toThrow();
    expect(() => resizeSingleBoxPocket(cad, source, selected, 0)).toThrow();
    const outside = cad.getSubShapes(source, "face").find((face) => cad.getSurfaceArea(face) > 500)!;
    expect(() => resizeSingleBoxPocket(cad, source, outside, 8)).toThrow();
    expect(cad.isValid(source)).toBe(true);
    expect(cad.getVolume(source)).toBeCloseTo(volume, 5);
  });
  it("preserves a pocket after the entire body is rotated", () => {
    const axis = { point: { x: 0, y: 0, z: 0 }, direction: { x: 1, y: 0, z: 0 } };
    const source = cad.importStep(cad.exportStep(cad.rotate(boxWithPocket(5), axis, Math.PI / 6)));
    const face = cad.getSubShapes(source, "face").find((candidate) => Math.abs(cad.getSurfaceArea(candidate) - 80) < 1e-6)!;
    const result = resizeSingleBoxPocket(cad, source, face, 8);
    const expected = cad.rotate(boxWithPocket(8), axis, Math.PI / 6);
    expect(cad.isValid(result)).toBe(true);
    expect(Math.abs(cad.getVolume(cad.cut(result, expected)))).toBeLessThan(1e-5);
    expect(Math.abs(cad.getVolume(cad.cut(expected, result)))).toBeLessThan(1e-5);
  });

  it("recognizes a rotated STEP pocket and rejects an L-shaped pocket and a boss", () => {
    const mark = cad.checkpoint();
    try {
      const axis = { point: { x: 0, y: 0, z: 0 }, direction: { x: 1, y: 0, z: 0 } };
      const reference = cad.rotate(boxWithPocket(5), axis, Math.PI / 6);
      const source = cad.importStep(cad.exportStep(reference));
      const result = recognizeBoxFeatures(cad, source);
      if (!result.ok) throw new Error(result.reason);
      const feature = result.features[0];
      expect(feature.kind).toBe("pocket");
      if (feature.kind !== "pocket") throw new Error("Missing pocket.");
      expect(feature.depth).toBeCloseTo(5, 6);
      expect(cad.isValid(source)).toBe(true);
      expect(cad.getVolume(source)).toBeGreaterThan(0);
      expect(Math.abs(cad.getVolume(cad.cut(source, reference)))).toBeLessThan(1e-5);
      expect(Math.abs(cad.getVolume(cad.cut(reference, source)))).toBeLessThan(1e-5);
      const lPocket = cad.cut(boxWithPocket(5), cad.translate(cad.makeBox(8, 8, 6), 20, 15, 15));
      const boss = cad.fuse(cad.makeBox(40, 30, 20), cad.translate(cad.makeBox(10, 8, 5), 12, 10, 20));
      for (const candidate of [lPocket, boss]) {
        const before = cad.importStep(cad.exportStep(candidate));
        const rejected = recognizeBoxFeatures(cad, candidate);
        expect(rejected.ok).toBe(false);
        if (!rejected.ok) expect(rejected.reason).toBeTruthy();
        expect(cad.isValid(candidate)).toBe(true);
        expect(Math.abs(cad.getVolume(cad.cut(candidate, before)))).toBeLessThan(1e-5);
        expect(Math.abs(cad.getVolume(cad.cut(before, candidate)))).toBeLessThan(1e-5);
      }
    } finally { cad.releaseSince(mark); }
  });

  it("recognizes an independent pocket and through/blind holes after STEP import", () => {
    const mark = cad.checkpoint();
    try {
      const through = cad.translate(cad.makeCylinder(2, 22), 32, 22, -1);
      const blind = cad.translate(cad.makeCylinder(1.5, 6), 6, 6, 15);
      const source = cad.importStep(cad.exportStep(cad.cut(cad.cut(boxWithPocket(5), through), blind)));
      const original = cad.importStep(cad.exportStep(source));
      const box = cad.cut(cad.cut(cad.makeBox(40, 30, 20), blind), through);
      const reference = cad.cut(box, cad.translate(cad.makeBox(10, 8, 6), 12, 10, 15));
      const result = recognizeBoxFeatures(cad, source);
      if (!result.ok) throw new Error(result.reason);
      expect(result.features.map((feature) => feature.kind).sort()).toEqual(["blind-hole", "pocket", "through-hole"]);
      const pocket = result.features.find((feature) => feature.kind === "pocket");
      if (!pocket || pocket.kind !== "pocket") throw new Error("Missing pocket.");
      expect([pocket.width, pocket.length, pocket.depth]).toEqual([8, 10, 5]);
      expect(pocket.wallFaces).toHaveLength(4);
      expect(cad.isValid(source)).toBe(true);
      expect(cad.getVolume(source)).toBeGreaterThan(0);
      expect(Math.abs(cad.getVolume(cad.cut(source, reference)))).toBeLessThan(1e-5);
      expect(Math.abs(cad.getVolume(cad.cut(reference, source)))).toBeLessThan(1e-5);
      expect(Math.abs(cad.getVolume(cad.cut(source, original)))).toBeLessThan(1e-5);
      expect(Math.abs(cad.getVolume(cad.cut(original, source)))).toBeLessThan(1e-5);
      const getSubShapes = cad.getSubShapes.bind(cad);
      const reverse = vi.spyOn(cad, "getSubShapes").mockImplementation((shape, type) => {
        const found = getSubShapes(shape, type);
        return type === "face" ? found.reverse() : found;
      });
      try {
        const reordered = recognizeBoxFeatures(cad, source);
        if (!reordered.ok) throw new Error(reordered.reason);
        expect(reordered.features.map((feature) => feature.kind).sort()).toEqual(["blind-hole", "pocket", "through-hole"]);
      } finally { reverse.mockRestore(); }
    } finally { cad.releaseSince(mark); }
  });

  it("refuses a hole intersecting a pocket without changing the source", () => {
    const mark = cad.checkpoint();
    try {
      const source = cad.cut(boxWithPocket(5), cad.translate(cad.makeCylinder(2, 22), 17, 14, -1));
      const original = cad.importStep(cad.exportStep(source));
      const result = recognizeBoxFeatures(cad, source);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reason).toBeTruthy();
      expect(cad.isValid(source)).toBe(true);
      expect(Math.abs(cad.getVolume(cad.cut(source, original)))).toBeLessThan(1e-5);
      expect(Math.abs(cad.getVolume(cad.cut(original, source)))).toBeLessThan(1e-5);
    } finally { cad.releaseSince(mark); }
  });
});

function chamferedBox(amount: number) {
  const box = cad.makeBox(40, 30, 20);
  const edge = cad.getSubShapes(box, "edge").find((candidate) => {
    const bounds = cad.getBoundingBox(candidate, false);
    return Math.abs(bounds.xmax) < 1e-6 && Math.abs(bounds.zmax) < 1e-6;
  })!;
  return cad.chamfer(box, [edge], amount);
}

function bevel(solid: ShapeHandle) {
  return cad.getSubShapes(solid, "face").find((face) => {
    const bounds = cad.getBoundingBox(face, false);
    return bounds.xmax - bounds.xmin > 0.1 && bounds.ymax - bounds.ymin > 0.1 && bounds.zmax - bounds.zmin > 0.1;
  })!;
}

it("recognizes two independent box chamfers regardless of construction and topology order", () => {
  const mark = cad.checkpoint();
  try {
    const chamfer = (body: ShapeHandle, which: number) => {
      const solid = cad.isSolid(body) ? body : cad.getSubShapes(body, "solid")[0];
      const edge = cad.getSubShapes(solid, "edge").find((candidate) => {
        const bounds = cad.getBoundingBox(candidate, false);
        return which === 0
          ? Math.abs(bounds.xmax) < 1e-6 && Math.abs(bounds.zmax) < 1e-6
          : Math.abs(bounds.ymax) < 1e-6 && Math.abs(bounds.zmin - 20) < 1e-6;
      });
      if (!edge) throw new Error("Missing independent box edge.");
      return cad.chamfer(solid, [edge], which === 0 ? 2 : 3);
    };
    const create = (order: number[]) => order.reduce(chamfer, cad.makeBox(40, 30, 20));
    const reference = create([1, 0]);
    const source = cad.importStep(cad.exportStep(create([0, 1])));
    const snapshot = cad.importStep(cad.exportStep(source));
    const getSubShapes = cad.getSubShapes.bind(cad);
    for (const reverse of [false, true]) {
      const spy = reverse ? vi.spyOn(cad, "getSubShapes").mockImplementation((shape, type) => {
        const found = getSubShapes(shape, type);
        return type === "face" || type === "edge" ? found.reverse() : found;
      }) : null;
      let result;
      try { result = recognizeBoxFeatures(cad, source); } finally { spy?.mockRestore(); }
      if (!result.ok) throw new Error(result.reason);
      const chamfers = result.features.filter((feature) => feature.kind === "chamfer");
      expect(chamfers).toHaveLength(2);
      expect(chamfers.map((feature) => feature.size).sort((a, b) => a - b)[0]).toBeCloseTo(2, 6);
      expect(chamfers.map((feature) => feature.size).sort((a, b) => a - b)[1]).toBeCloseTo(3, 6);
      const sourceFaces = cad.getSubShapes(source, "face");
      const sourceEdges = cad.getSubShapes(source, "edge");
      for (const feature of chamfers) {
        expect(sourceFaces.some((face) => cad.isSame(face, feature.face))).toBe(true);
        expect(feature.boundaryEdges.every((edge) => sourceEdges.some((candidate) => cad.isSame(candidate, edge)))).toBe(true);
      }
    }
    expect(cad.isValid(source)).toBe(true);
    expect(cad.getSubShapes(source, "solid")).toHaveLength(1);
    expect(cad.getVolume(source)).toBeGreaterThan(0);
    for (const other of [snapshot, reference]) {
      expect(Math.abs(cad.getVolume(cad.cut(source, other)))).toBeLessThan(1e-5);
      expect(Math.abs(cad.getVolume(cad.cut(other, source)))).toBeLessThan(1e-5);
    }
  } finally { cad.releaseSince(mark); }
});

it("refuses three box chamfers without changing the source", () => {
  const mark = cad.checkpoint();
  try {
    const box = cad.makeBox(40, 30, 20);
    const edges = cad.getSubShapes(box, "edge").filter((edge) => {
      const bounds = cad.getBoundingBox(edge, false);
      return bounds.zmax - bounds.zmin > 19.9
        && !(Math.abs(bounds.xmin - 40) < 1e-6 && Math.abs(bounds.ymin - 30) < 1e-6);
    });
    expect(edges).toHaveLength(3);
    const source = cad.importStep(cad.exportStep(cad.chamfer(box, edges, 2)));
    const snapshot = cad.importStep(cad.exportStep(source));
    const result = recognizeBoxFeatures(cad, source);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBeTruthy();
    expect(cad.isValid(source)).toBe(true);
    expect(cad.getSubShapes(source, "solid")).toHaveLength(1);
    expect(cad.getVolume(source)).toBeGreaterThan(0);
    expect(Math.abs(cad.getVolume(cad.cut(source, snapshot)))).toBeLessThan(1e-5);
    expect(Math.abs(cad.getVolume(cad.cut(snapshot, source)))).toBeLessThan(1e-5);
  } finally { cad.releaseSince(mark); }
});

it("refuses parallel-normal chamfer candidates without changing the source", () => {
  const mark = cad.checkpoint();
  try {
    const box = cad.makeBox(40, 30, 20);
    const edges = cad.getSubShapes(box, "edge").filter((edge) => {
      const bounds = cad.getBoundingBox(edge, false);
      return bounds.ymax - bounds.ymin > 29.9
        && ((Math.abs(bounds.xmax) < 1e-6 && Math.abs(bounds.zmax) < 1e-6)
          || (Math.abs(bounds.xmin - 40) < 1e-6 && Math.abs(bounds.zmin - 20) < 1e-6));
    });
    expect(edges).toHaveLength(2);
    const source = cad.importStep(cad.exportStep(cad.chamfer(box, edges, 2)));
    const snapshot = cad.importStep(cad.exportStep(source));
    const result = recognizeBoxFeatures(cad, source);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBeTruthy();
    expect(cad.isValid(source)).toBe(true);
    expect(cad.getSubShapes(source, "solid")).toHaveLength(1);
    expect(cad.getVolume(source)).toBeGreaterThan(0);
    expect(Math.abs(cad.getVolume(cad.cut(source, snapshot)))).toBeLessThan(1e-5);
    expect(Math.abs(cad.getVolume(cad.cut(snapshot, source)))).toBeLessThan(1e-5);
  } finally { cad.releaseSince(mark); }
});

it("refuses intersecting box chamfers without changing the source", () => {
  const mark = cad.checkpoint();
  try {
    const first = chamferedBox(2);
    const edge = cad.getSubShapes(first, "edge").find((candidate) => {
      const bounds = cad.getBoundingBox(candidate, false);
      return Math.abs(bounds.xmax) < 1e-6 && Math.abs(bounds.ymax) < 1e-6 && bounds.zmax - bounds.zmin > 10;
    });
    if (!edge) throw new Error("Missing intersecting box edge.");
    const source = cad.importStep(cad.exportStep(cad.chamfer(first, [edge], 2)));
    const snapshot = cad.importStep(cad.exportStep(source));
    const result = recognizeBoxFeatures(cad, source);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBeTruthy();
    expect(cad.isValid(source)).toBe(true);
    expect(cad.getSubShapes(source, "solid")).toHaveLength(1);
    expect(cad.getVolume(source)).toBeGreaterThan(0);
    expect(Math.abs(cad.getVolume(cad.cut(source, snapshot)))).toBeLessThan(1e-5);
    expect(Math.abs(cad.getVolume(cad.cut(snapshot, source)))).toBeLessThan(1e-5);
  } finally { cad.releaseSince(mark); }
});

it("recognizes an independent chamfer and fillet, with or without a through hole", () => {
  for (const withHole of [false, true]) {
    const mark = cad.checkpoint();
    try {
      const feature = (body: ShapeHandle, kind: "chamfer" | "fillet") => {
        const solid = cad.isSolid(body) ? body : cad.getSubShapes(body, "solid")[0];
        const edge = cad.getSubShapes(solid, "edge").find((candidate) => {
          const bounds = cad.getBoundingBox(candidate, false);
          return kind === "chamfer" ? Math.abs(bounds.xmax) < 1e-6 && Math.abs(bounds.zmax) < 1e-6
            : Math.abs(bounds.xmin - 40) < 1e-6 && Math.abs(bounds.zmin - 20) < 1e-6;
        })!;
        return kind === "chamfer" ? cad.chamfer(solid, [edge], 2) : cad.fillet(solid, [edge], 3);
      };
      const bore = (body: ShapeHandle) => withHole
        ? cad.cut(body, cad.translate(cad.makeCylinder(2, 22), 20, 15, -1)) : body;
      const reference = bore(feature(feature(cad.makeBox(40, 30, 20), "fillet"), "chamfer"));
      const source = cad.importStep(cad.exportStep(bore(feature(feature(cad.makeBox(40, 30, 20), "chamfer"), "fillet"))));
      const result = recognizeBoxFeatures(cad, source);
      if (!result.ok) throw new Error(result.reason);
      expect(result.features.map((item) => item.kind).sort()).toEqual(withHole
        ? ["chamfer", "fillet", "through-hole"] : ["chamfer", "fillet"]);
      const getSubShapes = cad.getSubShapes.bind(cad);
      const reverse = vi.spyOn(cad, "getSubShapes").mockImplementation((shape, type) => {
        const found = getSubShapes(shape, type);
        return type === "face" || type === "edge" ? found.reverse() : found;
      });
      let reversed;
      try { reversed = recognizeBoxFeatures(cad, source); } finally { reverse.mockRestore(); }
      if (!reversed.ok) throw new Error(reversed.reason);
      expect(reversed.features.map((item) => item.kind).sort()).toEqual(result.features.map((item) => item.kind).sort());
      const sourceFaces = cad.getSubShapes(source, "face");
      const sourceEdges = cad.getSubShapes(source, "edge");
      for (const item of result.features) {
        expect(sourceFaces.some((face) => cad.isSame(face, item.face))).toBe(true);
        expect(item.boundaryEdges.every((edge) => sourceEdges.some((candidate) => cad.isSame(candidate, edge)))).toBe(true);
      }
      expect(cad.isValid(source)).toBe(true);
      expect(cad.getVolume(source)).toBeGreaterThan(0);
      expect(Math.abs(cad.getVolume(cad.cut(source, reference)))).toBeLessThan(1e-5);
      expect(Math.abs(cad.getVolume(cad.cut(reference, source)))).toBeLessThan(1e-5);
    } finally { cad.releaseSince(mark); }
  }
});

it("recognizes an independent pocket with either a chamfer or a fillet", () => {
  for (const kind of ["chamfer", "fillet"] as const) {
    const mark = cad.checkpoint();
    try {
      const base = cad.makeBox(40, 30, 20);
      const edge = cad.getSubShapes(base, "edge").find((candidate) => {
        const bounds = cad.getBoundingBox(candidate, false);
        return Math.abs(bounds.xmax) < 1e-6 && Math.abs(bounds.zmax) < 1e-6;
      })!;
      const treated = kind === "chamfer" ? cad.chamfer(base, [edge], 2) : cad.fillet(base, [edge], 2);
      const reference = cad.cut(treated, cad.translate(cad.makeBox(10, 8, 6), 12, 10, 15));
      const source = cad.importStep(cad.exportStep(reference));
      const result = recognizeBoxFeatures(cad, source);
      if (!result.ok) throw new Error(result.reason);
      expect(result.features.map((item) => item.kind).sort()).toEqual([kind, "pocket"].sort());
      const sourceFaces = cad.getSubShapes(source, "face");
      const sourceEdges = cad.getSubShapes(source, "edge");
      for (const item of result.features) {
        expect(sourceFaces.some((face) => cad.isSame(face, item.face))).toBe(true);
        expect(item.boundaryEdges.every((edge) => sourceEdges.some((candidate) => cad.isSame(candidate, edge)))).toBe(true);
        if (item.kind === "pocket") {
          expect(item.wallFaces).toHaveLength(4);
          expect(item.wallFaces.every((wall) => sourceFaces.some((face) => cad.isSame(face, wall)))).toBe(true);
        }
      }
      expect(cad.isValid(source)).toBe(true);
      expect(cad.getVolume(source)).toBeGreaterThan(0);
      expect(Math.abs(cad.getVolume(cad.cut(source, reference)))).toBeLessThan(1e-5);
      expect(Math.abs(cad.getVolume(cad.cut(reference, source)))).toBeLessThan(1e-5);
    } finally { cad.releaseSince(mark); }
  }
});

it("refuses a fillet intersecting a chamfer without changing the source", () => {
  const mark = cad.checkpoint();
  try {
    const chamfered = chamferedBox(2);
    const edge = cad.getSubShapes(chamfered, "edge").find((candidate) => {
      const bounds = cad.getBoundingBox(candidate, false);
      return Math.abs(bounds.xmax) < 1e-6 && Math.abs(bounds.ymax) < 1e-6 && bounds.zmax - bounds.zmin > 10;
    })!;
    const source = cad.fillet(chamfered, [edge], 2);
    const original = cad.importStep(cad.exportStep(source));
    const result = recognizeBoxFeatures(cad, source);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBeTruthy();
    expect(cad.isValid(source)).toBe(true);
    expect(Math.abs(cad.getVolume(cad.cut(source, original)))).toBeLessThan(1e-5);
    expect(Math.abs(cad.getVolume(cad.cut(original, source)))).toBeLessThan(1e-5);
  } finally { cad.releaseSince(mark); }
});

it("refuses a pocket intersecting a chamfer without changing the source", () => {
  const mark = cad.checkpoint();
  try {
    const source = cad.cut(chamferedBox(2), cad.translate(cad.makeBox(8, 8, 6), 0.5, 10, -1));
    const original = cad.importStep(cad.exportStep(source));
    const result = recognizeBoxFeatures(cad, source);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBeTruthy();
    expect(cad.isValid(source)).toBe(true);
    expect(cad.getVolume(source)).toBeGreaterThan(0);
    expect(Math.abs(cad.getVolume(cad.cut(source, original)))).toBeLessThan(1e-5);
    expect(Math.abs(cad.getVolume(cad.cut(original, source)))).toBeLessThan(1e-5);
  } finally { cad.releaseSince(mark); }
});

it("recognizes independent mixed features on X- and Y-axis STEP bodies", () => {
  for (const kind of ["chamfer", "fillet", "pocket"] as const) {
    for (const axis of [
      { point: { x: 0, y: 0, z: 0 }, direction: { x: 1, y: 0, z: 0 } },
      { point: { x: 0, y: 0, z: 0 }, direction: { x: 0, y: 1, z: 0 } },
    ]) {
      const mark = cad.checkpoint();
      try {
        const base = cad.makeBox(40, 30, 20);
        const edge = cad.getSubShapes(base, "edge").find((candidate) => {
          const bounds = cad.getBoundingBox(candidate, false);
          return Math.abs(bounds.xmax) < 1e-6 && Math.abs(bounds.zmax) < 1e-6;
        })!;
        const featured = kind === "chamfer" ? cad.chamfer(base, [edge], 2)
          : kind === "fillet" ? cad.fillet(base, [edge], 2)
            : cad.cut(base, cad.translate(cad.makeBox(10, 8, 6), 12, 10, 15));
        const original = cad.cut(featured, cad.translate(cad.makeCylinder(2, 22), 32, 22, -1));
        const reference = cad.translate(cad.rotate(original, axis, Math.PI / 2), 7, 11, 45);
        const source = cad.importStep(cad.exportStep(reference));
        const result = recognizeBoxFeatures(cad, source);
        if (!result.ok) throw new Error(result.reason);
        expect(result.features.map((feature) => feature.kind).sort()).toEqual([kind, "through-hole"].sort());
        const sourceFaces = cad.getSubShapes(source, "face");
        const sourceEdges = cad.getSubShapes(source, "edge");
        for (const feature of result.features) {
          expect(sourceFaces.some((face) => cad.isSame(face, feature.face))).toBe(true);
          expect(feature.boundaryEdges.every((edge) => sourceEdges.some((candidate) => cad.isSame(candidate, edge)))).toBe(true);
        }
        expect(cad.isValid(source)).toBe(true);
        expect(cad.getVolume(source)).toBeGreaterThan(0);
        expect(Math.abs(cad.getVolume(cad.cut(source, reference)))).toBeLessThan(1e-5);
        expect(Math.abs(cad.getVolume(cad.cut(reference, source)))).toBeLessThan(1e-5);
      } finally { cad.releaseSince(mark); }
    }
  }
});

describe("history-free single box chamfer", () => {
  it("recognizes a chamfer and its boundary without changing the STEP body", () => {
    const mark = cad.checkpoint();
    try {
      const source = cad.importStep(cad.exportStep(chamferedBox(2)));
      const face = bevel(source);
      const original = cad.importStep(cad.exportStep(source));
      const feature = recognizeSingleBoxEdgeTreatment(cad, source, face, "chamfer");
      expect(feature.kind).toBe("chamfer");
      expect(cad.isSame(feature.face, face)).toBe(true);
      expect(feature.size).toBeCloseTo(2, 6);
      expect(feature.boundaryEdges).toHaveLength(4);
      expect(feature.boundaryEdges.every((edge) => cad.curveType(edge) === "line")).toBe(true);
      const recognition = recognizeBoxFeatures(cad, source);
      expect(recognition.ok).toBe(true);
      if (!recognition.ok) throw new Error(recognition.reason);
      expect(recognition.features.map((item) => item.kind)).toEqual(["chamfer"]);
      expect(cad.isValid(source)).toBe(true);
      expect(Math.abs(cad.getVolume(cad.cut(source, original)))).toBeLessThan(1e-5);
      expect(Math.abs(cad.getVolume(cad.cut(original, source)))).toBeLessThan(1e-5);
      expect(() => recognizeSingleBoxEdgeTreatment(cad, source, face, "fillet")).toThrow();
    } finally {
      cad.releaseSince(mark);
    }
  });

  it("recognizes an independent chamfer and through/blind holes without changing the body", () => {
    const mark = cad.checkpoint();
    try {
      const withThrough = cad.cut(chamferedBox(2), cad.translate(cad.makeCylinder(3, 22), 25, 15, -1));
      const source = cad.importStep(cad.exportStep(cad.cut(withThrough, cad.translate(cad.makeCylinder(2, 6), 12, 8, 15))));
      const original = cad.importStep(cad.exportStep(source));
      const boxCut = cad.cut(
        cad.cut(cad.makeBox(40, 30, 20), cad.translate(cad.makeCylinder(2, 6), 12, 8, 15)),
        cad.translate(cad.makeCylinder(3, 22), 25, 15, -1),
      );
      const box = cad.getSubShapes(boxCut, "solid")[0];
      const boxEdge = cad.getSubShapes(box, "edge").find((edge) => {
        const bounds = cad.getBoundingBox(edge, false);
        return Math.abs(bounds.xmax) < 1e-6 && Math.abs(bounds.zmax) < 1e-6;
      })!;
      const reference = cad.chamfer(box, [boxEdge], 2);
      const result = recognizeBoxFeatures(cad, source);
      if (!result.ok) throw new Error(result.reason);
      expect(result.features.map((feature) => feature.kind).sort()).toEqual(["blind-hole", "chamfer", "through-hole"]);
      const chamfer = result.features.find((feature) => feature.kind === "chamfer");
      if (!chamfer || chamfer.kind !== "chamfer") throw new Error("Missing chamfer.");
      expect(chamfer.size).toBeCloseTo(2, 6);
      for (const feature of result.features) {
        expect(cad.getSubShapes(source, "face").some((face) => cad.isSame(face, feature.face))).toBe(true);
        for (const edge of feature.boundaryEdges) {
          expect(cad.getSubShapes(source, "edge").some((candidate) => cad.isSame(candidate, edge))).toBe(true);
        }
      }
      expect(cad.isValid(source)).toBe(true);
      expect(cad.getVolume(source)).toBeGreaterThan(0);
      expect(Math.abs(cad.getVolume(cad.cut(source, original)))).toBeLessThan(1e-5);
      expect(Math.abs(cad.getVolume(cad.cut(original, source)))).toBeLessThan(1e-5);
      expect(cad.isValid(reference)).toBe(true);
      expect(Math.abs(cad.getVolume(cad.cut(source, reference)))).toBeLessThan(1e-5);
      expect(Math.abs(cad.getVolume(cad.cut(reference, source)))).toBeLessThan(1e-5);
      const getSubShapes = cad.getSubShapes.bind(cad);
      const reverse = vi.spyOn(cad, "getSubShapes").mockImplementation((shape, type) => {
        const found = getSubShapes(shape, type);
        return type === "face" ? found.reverse() : found;
      });
      try {
        const reordered = recognizeBoxFeatures(cad, source);
        if (!reordered.ok) throw new Error(reordered.reason);
        expect(reordered.features.map((feature) => feature.kind).sort()).toEqual(["blind-hole", "chamfer", "through-hole"]);
      } finally { reverse.mockRestore(); }
    } finally {
      cad.releaseSince(mark);
    }
  });

  it("refuses a hole that intersects a chamfer without changing the source", () => {
    const mark = cad.checkpoint();
    try {
      const source = cad.cut(chamferedBox(3), cad.translate(cad.makeCylinder(2, 22), 1.5, 15, -1));
      const original = cad.importStep(cad.exportStep(source));
      const result = recognizeBoxFeatures(cad, source);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reason).toBeTruthy();
      expect(cad.isValid(source)).toBe(true);
      expect(Math.abs(cad.getVolume(cad.cut(source, original)))).toBeLessThan(1e-5);
      expect(Math.abs(cad.getVolume(cad.cut(original, source)))).toBeLessThan(1e-5);
    } finally { cad.releaseSince(mark); }
  });

  it("propagates kernel memory faults instead of reporting an unsupported mixed body", () => {
    const mark = cad.checkpoint();
    try {
      const source = cad.cut(chamferedBox(2), cad.translate(cad.makeCylinder(3, 22), 25, 15, -1));
      const fault = new Error("memory access out of bounds");
      const defeature = vi.spyOn(cad, "defeature").mockImplementation(() => { throw fault; });
      try {
        expect(() => recognizeBoxFeatures(cad, source)).toThrow(fault);
      } finally { defeature.mockRestore(); }
      expect(cad.isValid(source)).toBe(true);
    } finally { cad.releaseSince(mark); }
  });

  it("recognizes a rotated STEP chamfer despite reversed face enumeration", () => {
    const mark = cad.checkpoint();
    try {
      const axis = { point: { x: 0, y: 0, z: 0 }, direction: { x: 0, y: 0, z: 1 } };
      const reference = cad.rotate(chamferedBox(3), axis, Math.PI / 6);
      const source = cad.importStep(cad.exportStep(reference));
      const getSubShapes = cad.getSubShapes.bind(cad);
      const reverse = vi.spyOn(cad, "getSubShapes").mockImplementation((shape, type) => {
        const found = getSubShapes(shape, type);
        return type === "face" ? found.reverse() : found;
      });
      let recognition;
      try { recognition = recognizeBoxFeatures(cad, source); } finally { reverse.mockRestore(); }
      if (!recognition.ok) throw new Error(recognition.reason);
      const feature = recognition.features[0];
      expect(feature.kind).toBe("chamfer");
      if (feature.kind !== "chamfer") throw new Error("Missing chamfer.");
      expect(feature.size).toBeCloseTo(3, 6);
      expect(cad.isValid(source)).toBe(true);
      expect(cad.getVolume(source)).toBeGreaterThan(0);
      expect(Math.abs(cad.getVolume(cad.cut(source, reference)))).toBeLessThan(1e-5);
      expect(Math.abs(cad.getVolume(cad.cut(reference, source)))).toBeLessThan(1e-5);
    } finally { cad.releaseSince(mark); }
  });
  for (const [before, after] of [[2, 4], [4, 1]]) {
    it(`changes ${before} mm to ${after} mm on a STEP round-trip`, () => {
      const original = cad.importStep(cad.exportStep(chamferedBox(before)));
      const result = resizeSingleBoxChamfer(cad, original, bevel(original), after);
      expect(cad.isValid(result)).toBe(true);
      expect(cad.getVolume(result)).toBeCloseTo(40 * 30 * 20 - 30 * after * after / 2, 5);
      const bb = cad.getBoundingBox(result, false);
      expect(bb.xmax - bb.xmin).toBeCloseTo(40, 5);
      expect(bb.ymax - bb.ymin).toBeCloseTo(30, 5);
      expect(bb.zmax - bb.zmin).toBeCloseTo(20, 5);
      expect(cad.getSubShapes(result, "face").map((face) => cad.surfaceType(face))).toEqual(Array(7).fill("plane"));
      const bevelBounds = cad.getBoundingBox(bevel(result), false);
      expect(bevelBounds.xmax - bevelBounds.xmin).toBeCloseTo(after, 5);
      expect(bevelBounds.zmax - bevelBounds.zmin).toBeCloseTo(after, 5);
      const expected = chamferedBox(after);
      expect(Math.abs(cad.getVolume(cad.cut(result, expected)))).toBeLessThan(1e-5);
      expect(Math.abs(cad.getVolume(cad.cut(expected, result)))).toBeLessThan(1e-5);
      const reimport = cad.importStep(cad.exportStep(result));
      expect(cad.isValid(reimport)).toBe(true);
      expect(cad.getVolume(reimport)).toBeCloseTo(cad.getVolume(result), 5);
    });
  }

  it("refuses an ordinary box face and invalid dimensions without changing the source", () => {
    const source = cad.makeBox(40, 30, 20);
    const face = cad.getSubShapes(source, "face")[0];
    expect(() => resizeSingleBoxChamfer(cad, source, face, 4)).toThrow();
    expect(() => resizeSingleBoxChamfer(cad, source, face, 0)).toThrow();
    expect(cad.getVolume(source)).toBeCloseTo(24000, 5);
  });

  it("rejects an oversized chamfer without changing the selected body", () => {
    const source = chamferedBox(2);
    const volume = cad.getVolume(source);
    expect(() => resizeSingleBoxChamfer(cad, source, bevel(source), 100)).toThrow();
    const plainFace = cad.getSubShapes(source, "face").find((face) => !cad.isSame(face, bevel(source)))!;
    expect(() => resizeSingleBoxChamfer(cad, source, plainFace, 4)).toThrow();
    expect(cad.isValid(source)).toBe(true);
    expect(cad.getVolume(source)).toBeCloseTo(volume, 5);
  });

  it("resizes a chamfer after rotating the whole STEP body", () => {
    const axis = { point: { x: 0, y: 0, z: 0 }, direction: { x: 0, y: 0, z: 1 } };
    const source = chamferedBox(2);
    const originalBevel = bevel(source);
    const center = cad.getSurfaceCenterOfMass(originalBevel);
    const rotated = cad.rotate(source, axis, Math.PI / 6);
    const step = cad.importStep(cad.exportStep(rotated));
    const expectedCenter = {
      x: center.x * Math.cos(Math.PI / 6) - center.y * Math.sin(Math.PI / 6),
      y: center.x * Math.sin(Math.PI / 6) + center.y * Math.cos(Math.PI / 6),
      z: center.z,
    };
    const picked = cad.getSubShapes(step, "face").find((face) => {
      const actual = cad.getSurfaceCenterOfMass(face);
      return Math.hypot(actual.x - expectedCenter.x, actual.y - expectedCenter.y, actual.z - expectedCenter.z) < 1e-5;
    })!;
    expect(picked).toBeDefined();
    const result = resizeSingleBoxChamfer(cad, step, picked, 4);
    const expected = cad.rotate(chamferedBox(4), axis, Math.PI / 6);
    expect(cad.isValid(result)).toBe(true);
    expect(cad.getVolume(result)).toBeCloseTo(24000 - 30 * 4 * 4 / 2, 4);
    expect(Math.abs(cad.getVolume(cad.cut(result, expected)))).toBeLessThan(1e-5);
    expect(Math.abs(cad.getVolume(cad.cut(expected, result)))).toBeLessThan(1e-5);
  });
});
