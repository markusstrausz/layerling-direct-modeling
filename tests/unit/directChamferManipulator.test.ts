// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, expect, it, vi } from "vitest";
import { DirectModelingManipulator } from "@/components/workplane/DirectModelingManipulator";
import { setLanguage, t } from "@/lib/i18n";
import type { WorkplaneShape } from "@/types/layerling";

const inspection = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock("@/lib/geometryWorker", () => ({ inspectImportedBoxFeaturesOffThread: inspection.run }));

beforeAll(async () => { await setLanguage("en", false); });
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function panel(editableFeature: "chamfer" | "fillet" | "hole" | "pocket" | null, checkingFeature: boolean, axis: "x" | "y" | "z" = "x", faceSketchPick = false, selected = true) {
  const noop = () => {};
  return renderToStaticMarkup(createElement(DirectModelingManipulator, {
    shape: null,
    face: selected ? { shapeId: "box", axis, side: 1 } : null,
    error: null,
    previewDistance: 0,
    hasPreview: false,
    operation: editableFeature ?? (axis === "z" ? "rotate" : "move"),
    previewAngle: 0,
    editableFeature,
    checkingFeature,
    faceSketchPick,
    onPreview: noop,
    onOperationChange: noop,
    onAnglePreview: noop,
    onExtendPreview: noop,
    onEdgeTreatmentPreview: noop,
    onApply: noop,
    onCancel: noop,
    onChamfer: noop,
    onFillet: noop,
    onSketchFromFace: noop,
  }));
}

it("offers face sketching before and after face selection and shows the active picking state", () => {
  for (const markup of [panel(null, false, "x", false, false), panel(null, true), panel(null, false)]) {
    expect(markup).toContain(t("camera.sketchFromFace"));
    expect(markup).toContain('aria-pressed="false"');
  }
  const picking = panel(null, false, "x", true);
  expect(picking).toContain(t("status.faceSketchStart"));
  expect(picking).toContain('aria-pressed="true"');
  expect(picking).not.toContain("Rotate face");
});

it("invokes face sketching even while feature recognition is pending", () => {
  const onSketchFromFace = vi.fn();
  const noop = () => {};
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    act(() => root.render(createElement(DirectModelingManipulator, {
      shape: null, face: { shapeId: "box", axis: "x", side: 1 },
      error: null, previewDistance: 0, hasPreview: false, operation: "move",
      previewAngle: 0, editableFeature: null, checkingFeature: true, faceSketchPick: false,
      onPreview: noop, onOperationChange: noop, onAnglePreview: noop, onExtendPreview: noop,
      onEdgeTreatmentPreview: noop, onApply: noop, onCancel: noop, onChamfer: noop, onFillet: noop, onSketchFromFace,
    })));
    const button = Array.from(host.querySelectorAll("button")).find((item) => item.textContent === t("camera.sketchFromFace"));
    expect(button).toBeDefined();
    act(() => button!.click());
    expect(onSketchFromFace).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});

it("offers the existing chamfer edit only after recognition", () => {
  const checking = panel(null, true);
  expect(checking).toContain(t("directModeling.checkingFeature"));
  expect(checking).not.toContain(t("directModeling.resizeChamfer"));
  const ordinary = panel(null, false);
  expect(ordinary).not.toContain(t("directModeling.resizeChamfer"));
  const recognized = panel("chamfer", false);
  expect(recognized).toContain(t("directModeling.resizeChamfer"));
  expect(recognized).toContain(t("directModeling.chamferWidth"));
  expect(recognized).not.toContain("Rotate face");
});

it("offers the existing fillet edit only after recognition", () => {
  const ordinary = panel(null, false);
  expect(ordinary).not.toContain(t("directModeling.resizeFillet"));
  const recognized = panel("fillet", false);
  expect(recognized).toContain(t("directModeling.resizeFillet"));
  expect(recognized).toContain(t("directModeling.filletRadius"));
  expect(recognized).not.toContain("Rotate face");
});

it("offers the through-hole edit only after recognition", () => {
  expect(panel(null, false)).not.toContain(t("directModeling.resizeHole"));
  const recognized = panel("hole", false);
  expect(recognized).toContain(t("directModeling.resizeHole"));
  expect(recognized).toContain(t("directModeling.holeDiameter"));
  expect(recognized).not.toContain("Rotate face");
});

it("displays hole diameter and previews half the entered diameter as radius", () => {
  const preview = vi.fn();
  const noop = () => {};
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    act(() => root.render(createElement(DirectModelingManipulator, {
      shape: null, face: { shapeId: "box", axis: "x", side: 1 },
      error: null, previewDistance: 2, hasPreview: false, operation: "hole",
      previewAngle: 0, editableFeature: "hole", checkingFeature: false, faceSketchPick: false,
      onPreview: noop, onOperationChange: noop, onAnglePreview: noop, onExtendPreview: noop,
      onEdgeTreatmentPreview: preview, onApply: noop, onCancel: noop, onChamfer: noop, onFillet: noop, onSketchFromFace: noop,
    })));
    const input = host.querySelector("input[type=text]")!;
    expect(input.inputMode).toBe("decimal");
    expect(input.value).toBe("4");
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    act(() => {
      setter.call(input, "10,5");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(preview).toHaveBeenCalledWith(5.25);
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});

it("offers the pocket edit only after recognition", () => {
  expect(panel(null, false)).not.toContain(t("directModeling.resizePocket"));
  const recognized = panel("pocket", false);
  expect(recognized).toContain(t("directModeling.resizePocket"));
  expect(recognized).toContain(t("directModeling.pocketDepth"));
  expect(recognized).not.toContain("Rotate face");
});

it("labels the actual rotation axis of a Z face", () => {
  expect(panel(null, false, "z")).toContain("Angle around X axis");
});

it("discards stale read-only inspection results when the selected body changes", async () => {
  let resolveFirst!: (result: { ok: true; features: [] }) => void;
  inspection.run.mockReset();
  inspection.run.mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }));
  inspection.run.mockResolvedValueOnce({ ok: true, features: [
    { kind: "through-hole", radius: 2, depth: 10, faces: [{}], edges: [{}, {}] },
    { kind: "blind-hole", radius: 3, depth: 5, faces: [{}, {}], edges: [{}, {}] },
    { kind: "chamfer", size: 2, faces: [{}], edges: [{}, {}, {}, {}] },
    { kind: "fillet", size: 3, faces: [{}], edges: [{}, {}, {}, {}] },
    { kind: "pocket", width: 4, length: 5, depth: 6, faces: [{}, {}, {}, {}, {}], edges: [{}, {}, {}, {}] },
  ] });
  inspection.run.mockResolvedValueOnce({ ok: false, reason: "Ambiguous topology." });
  inspection.run.mockRejectedValueOnce(new Error("Worker failed"));
  const shape: WorkplaneShape = {
    id: "a", name: "A", kind: "mesh", color: "#888888", x: 0, z: 0, elevation: 0,
    size: 10, width: 10, depth: 10, height: 10, rotation: 0,
    importedMesh: { positions: [], baseWidth: 10, baseDepth: 10, baseHeight: 10, triangleCount: 0, sourceFormat: "step", brepStep: "STEP" },
  };
  const noop = () => {};
  const props = {
    face: { shapeId: "a", axis: "x" as const, side: 1 as const }, error: null, previewDistance: 0,
    hasPreview: false, operation: "move" as const, previewAngle: 0, editableFeature: null,
    checkingFeature: false, faceSketchPick: false, onPreview: noop, onOperationChange: noop,
    onAnglePreview: noop, onExtendPreview: noop, onEdgeTreatmentPreview: noop, onApply: noop,
    onCancel: noop, onChamfer: noop, onFillet: noop, onSketchFromFace: noop,
  };
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const button = () => Array.from(host.querySelectorAll("button")).find((item) => item.textContent === t("directModeling.inspectFeatures"))!;
  try {
    act(() => root.render(createElement(DirectModelingManipulator, { ...props, shape })));
    act(() => button().click());
    const oldSignal = inspection.run.mock.calls[0][1] as AbortSignal;
    expect(host.textContent).toContain(t("directModeling.inspectFeaturesRunning"));
    act(() => root.render(createElement(DirectModelingManipulator, { ...props, shape: { ...shape, id: "b" } })));
    expect(oldSignal.aborted).toBe(true);
    await act(async () => { resolveFirst({ ok: true, features: [] }); });
    expect(host.textContent).not.toContain("Read-only inspection.");
    await act(async () => { button().click(); });
    for (const label of ["Through hole:", "Blind hole:", "Chamfer:", "Fillet:", "Pocket:", "faces: 5; boundary edges: 4"]) {
      expect(host.textContent).toContain(label);
    }
    expect(host.textContent).toContain("does not enable editing");
    await act(async () => { button().click(); });
    expect(host.textContent).toContain("Ambiguous topology.");
    await act(async () => { button().click(); });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Worker failed");
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});
