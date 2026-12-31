import { describe, expect, it } from "vitest";
import { directFaceAxis, directPickFaceAxis, dominantFaceAxis, isDirectFeatureCylinderHit, movePlanarBoxFace, type DirectFaceSelection } from "@/lib/directModeling";
import type { WorkplaneShape } from "@/types/layerling";

const box: WorkplaneShape = {
  id: "box",
  name: "Box",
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

describe("direct box face movement", () => {
  it("moves an X face outward by 20 mm, producing a 120 x 60 x 40 box", () => {
    const face: DirectFaceSelection = { shapeId: box.id, axis: "x", side: 1 };
    const result = movePlanarBoxFace(box, face, 20);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.shape).toMatchObject({ width: 120, depth: 60, height: 40, x: 10, z: 0, elevation: 0, size: 120 });
  });

  it("recognizes hits on either side of the selected cylinder, not planar or opposite-facing surfaces", () => {
    const cylinder = { radius: 5, origin: [0, 0, 0] as [number, number, number], axis: [0, 2, 0] as [number, number, number] };
    const selectedPoint = [5, 2, 0], selectedNormal = [-1, 0, 0];
    expect(isDirectFeatureCylinderHit(cylinder, [-5, 4, 0], [1, 0, 0], selectedPoint, selectedNormal)).toBe(true);
    expect(isDirectFeatureCylinderHit(cylinder, [5, 4, 0], [0, 1, 0], selectedPoint, selectedNormal)).toBe(false);
    expect(isDirectFeatureCylinderHit(cylinder, [5, 4, 0], [1, 0, 0], selectedPoint, selectedNormal)).toBe(false);
    expect(isDirectFeatureCylinderHit(cylinder, [4, 4, 0], [-1, 0, 0], selectedPoint, selectedNormal)).toBe(false);
  });

  it("keeps the opposite face fixed when the negative X face moves outward", () => {
    const result = movePlanarBoxFace(box, { shapeId: box.id, axis: "x", side: -1 }, 20);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.shape).toMatchObject({ width: 120, x: -10 });
  });

  it("keeps the opposite face fixed when a Y face moves", () => {
    const bottom = movePlanarBoxFace(box, { shapeId: box.id, axis: "y", side: -1 }, 20);
    const top = movePlanarBoxFace(box, { shapeId: box.id, axis: "y", side: 1 }, 20);
    expect(bottom.ok).toBe(true);
    expect(top.ok).toBe(true);
    if (!bottom.ok || !top.ok) return;
    expect(bottom.shape).toMatchObject({ height: 60, elevation: -20 });
    expect(top.shape).toMatchObject({ height: 60, elevation: 0 });
  });

  it("rejects unsupported bodies and moves that collapse a dimension", () => {
    expect(movePlanarBoxFace({ ...box, kind: "roundedBox" }, { shapeId: box.id, axis: "x", side: 1 }, 20).ok).toBe(false);
    expect(movePlanarBoxFace(box, { shapeId: box.id, axis: "x", side: 1 }, -100).ok).toBe(false);
  });

  it("only maps axis-aligned planar normals", () => {
    expect(directFaceAxis({ x: 1, y: 0, z: 0 })).toEqual({ axis: "x", side: 1 });
    expect(directFaceAxis({ x: -1, y: 0, z: 0 })).toEqual({ axis: "x", side: -1 });
    expect(directFaceAxis({ x: 0.7, y: 0.7, z: 0 })).toBeNull();
    expect(dominantFaceAxis({ x: 0.7, y: 0.7, z: 0 })).toEqual({ axis: "x", side: 1 });
    expect(dominantFaceAxis({ x: 0, y: 0, z: 0 })).toBeNull();
  });

  it("uses the object's local face axis after rotating the whole object", () => {
    const localNormal = { x: 1, y: 0, z: 0 };
    const worldNormal = { x: 0.5, y: 0, z: -Math.sqrt(3) / 2 };
    expect(dominantFaceAxis(worldNormal)).toEqual({ axis: "z", side: -1 });
    expect(directPickFaceAxis(localNormal, true)).toEqual({ axis: "x", side: 1 });
    expect(directPickFaceAxis({ x: 0.7, y: 0.7, z: 0 }, false)).toBeNull();
    expect(directPickFaceAxis({ x: 0.7, y: 0.7, z: 0 }, true)).toEqual({ axis: "x", side: 1 });
  });
});
