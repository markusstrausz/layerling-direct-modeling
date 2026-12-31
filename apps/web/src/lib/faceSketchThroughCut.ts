import { loadBrepWithOcct, occtKernel } from "@/lib/brepKernel";
import { validateSingleSolid } from "@/lib/geometryValidationService";
import { exportShapesToStep } from "@/lib/stepExport";
import { importedShapeFromStep } from "@/lib/stepImport";
import { carryPreservedShapeMetadata } from "@/lib/shapeMetadataCarry";
import type { WorkplaneShape } from "@/types/layerling";

export async function faceSketchThroughCut(target: WorkplaneShape, cutter: WorkplaneShape): Promise<WorkplaneShape> {
  const bodyFile = await exportShapesToStep([target]);
  const toolFile = await exportShapesToStep([cutter]);
  if (bodyFile.exportedCount !== 1 || toolFile.exportedCount !== 1 || bodyFile.skipped.length || toolFile.skipped.length) {
    throw new Error("The body or sketch cannot be exported as exact CAD geometry.");
  }
  const bodyText = await bodyFile.blob.text();
  const toolText = await toolFile.blob.text();
  await loadBrepWithOcct();
  const kernel = occtKernel();
  if (!kernel) throw new Error("The CAD kernel is unavailable.");
  const mark = kernel.checkpoint();
  let step: string;
  try {
    const body = validateSingleSolid(kernel, kernel.importStep(bodyText));
    const tool = validateSingleSolid(kernel, kernel.importStep(toolText));
    if (!body.ok) throw new Error(body.reason);
    if (!tool.ok) throw new Error(tool.reason);
    const cut = validateSingleSolid(kernel, kernel.cut(body.solid, tool.solid));
    if (!cut.ok) throw new Error(cut.reason);
    if (body.volume - cut.volume <= Math.max(1e-7, body.volume * 1e-8)) {
      throw new Error("The sketch does not remove material from the body.");
    }
    step = kernel.exportStep(cut.solid);
  } finally {
    kernel.releaseSince(mark);
  }
  const result = await importedShapeFromStep(`${target.name}.step`, new TextEncoder().encode(step).buffer, { keepPosition: true });
  if (!result.importedMesh?.brepStep) throw new Error("The cut could not be stored as exact CAD geometry.");
  return carryPreservedShapeMetadata(target, { ...result, id: target.id, name: target.name, color: target.color });
}
