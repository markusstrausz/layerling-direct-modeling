import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { expect, test } from "@playwright/test";

const requireFromRoot = createRequire(join(process.cwd(), "package.json"));

test("moves an X-face with preview, cancel, undo/redo, mode switch, and reload", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "showSaveFilePicker", { configurable: true, value: undefined });
    Object.defineProperty(window, "showOpenFilePicker", { configurable: true, value: undefined });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Create new 3D design" }).click();

  await page.getByRole("button", { name: "Add shape" }).click();
  await page
    .getByRole("region", { name: "Basic shapes" })
    .getByRole("button", { name: "Box", exact: true })
    .click();
  await page.getByRole("region", { name: "Workplane" }).click();
  await expect(page.getByRole("complementary", { name: "Box settings" })).toBeVisible();

  for (const [label, value] of [
    ["Width", "100"],
    ["Length", "60"],
    ["Height", "40"],
  ] as const) {
    const field = page.getByRole("textbox", { name: new RegExp(`^${label}`) });
    await field.fill(value);
    await field.press("Enter");
    await expect(field).toHaveValue(`${value}.00`);
  }

  await page.getByRole("button", { name: "Direct modeling", exact: true }).click();
  await page.getByRole("button", { name: "Right view" }).click();

  const canvas = page.locator("canvas").first();
  const canvasBounds = await canvas.boundingBox();
  if (!canvasBounds) throw new Error("The workplane canvas is not visible.");

  const selectXFace = async () => {
    await page.mouse.click(
      canvasBounds.x + canvasBounds.width / 2,
      canvasBounds.y + canvasBounds.height * 0.265,
    );
    await expect(page.getByText("Box — X-face", { exact: true })).toBeVisible();
  };
  const previewMove = async () => {
    const distance = page.getByRole("textbox", { name: "Move face along its normal (mm)" });
    await distance.fill("20");
    await distance.press("Enter");
    await expect(page.getByRole("slider", { name: "Drag to preview face movement" })).toHaveValue("20");
    await expect(page.getByRole("textbox", { name: /^Width/ })).toHaveValue("120.00");
    await expect(page.getByRole("textbox", { name: /^Length/ })).toHaveValue("60.00");
    await expect(page.getByRole("textbox", { name: /^Height/ })).toHaveValue("40.00");
  };

  await selectXFace();
  await previewMove();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("textbox", { name: /^Width/ })).toHaveValue("100.00");

  await selectXFace();
  await previewMove();
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.getByRole("textbox", { name: /^Width/ })).toHaveValue("120.00");

  await page.keyboard.press("Control+z");
  await expect(page.getByRole("textbox", { name: /^Width/ })).toHaveValue("100.00");
  await page.keyboard.press("Control+y");
  await expect(page.getByRole("textbox", { name: /^Width/ })).toHaveValue("120.00");

  await page.getByRole("button", { name: "Classic", exact: true }).click();
  await expect(page.getByRole("button", { name: "Classic", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByRole("textbox", { name: /^Width/ })).toHaveValue("120.00");

  await page.reload();
  await page.getByRole("button", { name: "Show object list" }).click();
  await expect(page.getByRole("option")).toHaveCount(1);
  await page.getByRole("option").click();
  await expect(page.getByRole("textbox", { name: /^Width/ })).toHaveValue("120.00");
  await expect(page.getByRole("textbox", { name: /^Length/ })).toHaveValue("60.00");
  await expect(page.getByRole("textbox", { name: /^Height/ })).toHaveValue("40.00");

  await page.getByRole("button", { name: /File: click to show its tools/ }).click();
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByRole("radio", { name: /LYL: layerling/ }).check();
  const lylDownloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save layerling design", exact: true }).click();
  const lylDownload = await lylDownloadPromise;
  expect(lylDownload.suggestedFilename()).toMatch(/\.lyl$/i);
  const lylPath = await lylDownload.path();
  if (!lylPath) throw new Error("The browser did not provide the exported LYL file.");
  expect((await readFile(lylPath)).byteLength).toBeGreaterThan(100);

  await page.evaluate(() => {
    const state = window as Window & {
      __lylTestBytes?: number[];
      __lylTestHandle?: { name: string; getFile(): Promise<File> };
      __lylTestName?: string;
    };
    state.__lylTestBytes = [];
    Object.defineProperty(window, "showOpenFilePicker", { configurable: true, value: async () => [] });
    Object.defineProperty(window, "showSaveFilePicker", {
      configurable: true,
      value: async (options: Record<string, unknown>) => {
        state.__lylTestName = typeof options.suggestedName === "string" ? options.suggestedName : "acceptance.lyl";
        const handle = {
          name: state.__lylTestName,
          getFile: async () => new File(
            [new Uint8Array(state.__lylTestBytes ?? [])],
            state.__lylTestName ?? "acceptance.lyl",
          ),
          createWritable: async () => ({
            write: async (data: Blob | ArrayBuffer | Uint8Array) => {
              const bytes = data instanceof Blob
                ? new Uint8Array(await data.arrayBuffer())
                : data instanceof ArrayBuffer ? new Uint8Array(data) : data;
              state.__lylTestBytes = Array.from(bytes);
            },
            close: async () => {},
            abort: async () => {},
          }),
        };
        state.__lylTestHandle = handle;
        return handle;
      },
    });
  });
  await page.getByRole("button", { name: /File: click to show its tools/ }).click();
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByRole("radio", { name: /LYL: layerling/ }).check();
  await page.getByRole("button", { name: "Save layerling design", exact: true }).click();
  await expect.poll(async () => page.evaluate(() => (
    (window as Window & { __lylTestBytes?: number[] }).__lylTestBytes?.length ?? 0
  ))).toBeGreaterThan(100);
  expect(await page.evaluate(() => (window as Window & { __lylTestName?: string }).__lylTestName)).toMatch(/\.lyl$/i);

  await page.evaluate(() => {
    const state = window as Window & { __lylTestHandle?: { name: string; getFile(): Promise<File> } };
    Object.defineProperty(window, "showOpenFilePicker", {
      configurable: true,
      value: async () => state.__lylTestHandle ? [state.__lylTestHandle] : [],
    });
  });
  await page.getByRole("button", { name: /File: click to show its tools/ }).click();
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await page.getByRole("button", { name: /^Open layerling design/ }).click();
  await page.getByRole("option").click();
  await expect(page.getByRole("textbox", { name: /^Width/ })).toHaveValue("120.00");

  await page.getByRole("button", { name: /File: click to show its tools/ }).click();
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByRole("radio", { name: /STEP: CAD/ }).check();
  const stepDownloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export STEP", exact: true }).click();
  const stepDownload = await stepDownloadPromise;
  expect(stepDownload.suggestedFilename()).toMatch(/\.step$/i);
  const stepPath = await stepDownload.path();
  if (!stepPath) throw new Error("The browser did not provide the exported STEP file.");
  const stepBytes = await readFile(stepPath);
  expect(stepBytes.toString("utf8")).toMatch(/^ISO-10303-21;/);

  const { OcctKernel } = await import("occt-wasm");
  const wasm = requireFromRoot.resolve("occt-wasm/dist/occt-wasm.wasm");
  const kernel = await OcctKernel.init({ wasm });
  const checkpoint = kernel.checkpoint();
  try {
    const imported = kernel.importStep(stepBytes.toString("utf8"));
    const solids = kernel.isSolid(imported) ? [imported] : kernel.getSubShapes(imported, "solid");
    expect(solids).toHaveLength(1);
    expect(kernel.isValid(solids[0])).toBe(true);
    const bounds = kernel.getBoundingBox(solids[0], false);
    expect(bounds.xmax - bounds.xmin).toBeCloseTo(120, 6);
    expect(bounds.ymax - bounds.ymin).toBeCloseTo(60, 6);
    expect(bounds.zmax - bounds.zmin).toBeCloseTo(40, 6);
    expect(kernel.getVolume(solids[0])).toBeCloseTo(120 * 60 * 40, 5);
    const reference = kernel.translate(kernel.makeBox(120, 60, 40), bounds.xmin, bounds.ymin, bounds.zmin);
    expect(Math.abs(kernel.getVolume(kernel.cut(solids[0], reference)))).toBeLessThan(1e-5);
    expect(Math.abs(kernel.getVolume(kernel.cut(reference, solids[0])))).toBeLessThan(1e-5);
  } finally {
    kernel.releaseSince(checkpoint);
  }

  await page.getByRole("button", { name: /File: click to show its tools/ }).click();
  const fileChooserPromise = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await page
    .getByRole("button", { name: /Drop STL, OBJ.*STEP/ })
    .click();
  await (await fileChooserPromise).setFiles({
    name: stepDownload.suggestedFilename(),
    mimeType: "application/step",
    buffer: stepBytes,
  });
  await expect(page.getByRole("option")).toHaveCount(2, { timeout: 60_000 });
});
