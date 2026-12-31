"use client";

import type { DirectFaceSelection } from "@/lib/directModeling";
import type { WorkplaneShape } from "@/types/layerling";
import { useEffect, useRef, useState } from "react";
import { t } from "@/lib/i18n";
import { useLanguage } from "@/lib/useLanguage";
import { inspectImportedBoxFeaturesOffThread } from "@/lib/geometryWorker";
import type { ImportedBoxFeature, ImportedBoxFeatureInspection } from "@/lib/geometryOperationService";
import { currentLengthUnitLabel, formatLengthMm, parseMeasurementInput } from "@/lib/measurementUnits";

type FeatureInspection = { shape: WorkplaneShape } & ({ status: "running" } | { status: "done"; result: ImportedBoxFeatureInspection } | { status: "error"; message: string });

function featureDescription(feature: ImportedBoxFeature): string {
  const length = (value: number) => `${formatLengthMm(value, 4)} ${currentLengthUnitLabel()}`;
  if ("radius" in feature) {
    return t(feature.kind === "through-hole" ? "directModeling.featureThrough" : "directModeling.featureBlind", {
      diameter: length(feature.radius * 2), depth: length(feature.depth),
    });
  }
  if ("size" in feature) {
    return t(feature.kind === "chamfer" ? "directModeling.featureChamfer" : "directModeling.featureFillet", { size: length(feature.size) });
  }
  return t("directModeling.featurePocket", { width: length(feature.width), length: length(feature.length), depth: length(feature.depth) });
}

export function DirectModelingManipulator({
  shape,
  face,
  error,
  previewDistance,
  hasPreview,
  operation,
  previewAngle,
  editableFeature,
  checkingFeature,
  faceSketchPick,
  onPreview,
  onOperationChange,
  onAnglePreview,
  onExtendPreview,
  onEdgeTreatmentPreview,
  onApply,
  onCancel,
  onChamfer,
  onFillet,
  onSketchFromFace,
}: {
  shape: WorkplaneShape | null;
  face: DirectFaceSelection | null;
  error: string | null;
  previewDistance: number;
  hasPreview: boolean;
  operation: "move" | "rotate" | "extend" | "chamfer" | "fillet" | "hole" | "pocket";
  previewAngle: number;
  editableFeature: "chamfer" | "fillet" | "hole" | "pocket" | null;
  checkingFeature: boolean;
  faceSketchPick: boolean;
  onPreview: (distance: number) => void;
  onOperationChange: (operation: "move" | "rotate" | "extend" | "chamfer" | "fillet" | "hole" | "pocket") => void;
  onAnglePreview: (angle: number) => void;
  onExtendPreview: (distance: number) => void;
  onEdgeTreatmentPreview: (distance: number) => void;
  onApply: () => void;
  onCancel: () => void;
  onChamfer: () => void;
  onFillet: () => void;
  onSketchFromFace: () => void;
}) {
  useLanguage();
  const [distance, setDistance] = useState("0");
  const [angle, setAngle] = useState("0");
  const [inspection, setInspection] = useState<FeatureInspection | null>(null);
  const inspectionRequest = useRef<AbortController | null>(null);
  const inspectionContext = useRef({ shape, faceSketchPick, checkingFeature, hasPreview });
  inspectionContext.current = { shape, faceSketchPick, checkingFeature, hasPreview };
  useEffect(() => setDistance(String(operation === "hole" ? Number((previewDistance * 2).toFixed(6)) : previewDistance)), [previewDistance, operation]);
  useEffect(() => setAngle(String(previewAngle)), [previewAngle]);
  useEffect(() => {
    setInspection(null);
    return () => {
      inspectionRequest.current?.abort();
      inspectionRequest.current = null;
    };
  }, [shape, faceSketchPick, checkingFeature, hasPreview]);
  const inspectFeatures = () => {
    if (!shape) return;
    inspectionRequest.current?.abort();
    const request = new AbortController();
    inspectionRequest.current = request;
    setInspection({ shape, status: "running" });
    const isCurrent = () => !request.signal.aborted && inspectionRequest.current === request
      && inspectionContext.current.shape === shape && !inspectionContext.current.faceSketchPick
      && !inspectionContext.current.checkingFeature && !inspectionContext.current.hasPreview;
    void inspectImportedBoxFeaturesOffThread(shape, request.signal).then(
      (result) => {
        if (isCurrent()) setInspection({ shape, status: "done", result });
      },
      (error: unknown) => {
        if (isCurrent()) setInspection({ shape, status: "error", message: error instanceof Error ? error.message : String(error) });
      },
    );
  };
  const setValue = (value: string) => {
    setDistance(value);
    const parsed = parseMeasurementInput(value);
    if (Number.isFinite(parsed)) onPreview(parsed);
  };
  const setAngleValue = (value: string) => {
    setAngle(value);
    const parsed = parseMeasurementInput(value);
    if (Number.isFinite(parsed)) onAnglePreview(parsed);
  };
  const setDistanceAndExtend = (value: string) => {
    setDistance(value);
    const parsed = parseMeasurementInput(value);
    if (Number.isFinite(parsed)) onExtendPreview(parsed);
  };
  const numericDistance = parseMeasurementInput(distance);
  const numericAngle = parseMeasurementInput(angle);

  const sketchAction = (
    <button type="button" aria-pressed={faceSketchPick} title={t("camera.sketchFromFaceHint")} onClick={onSketchFromFace}>
      {t("camera.sketchFromFace")}
    </button>
  );
  if (faceSketchPick) return <div className="direct-modeling-help"><p>{t("status.faceSketchStart")}</p>{sketchAction}</div>;
  const edgeActions = (
    <div className="direct-modeling-edge-actions">
      {sketchAction}
      <button type="button" onClick={onFillet}>{t("editor.tool.fillet")}</button>
      <button type="button" onClick={onChamfer}>{t("editor.tool.chamfer")}</button>
    </div>
  );
  if (!face) return <div className="direct-modeling-help"><p>{t("directModeling.pickFace")}</p>{edgeActions}</div>;
  if (checkingFeature) return <div className="direct-modeling-help"><p>{t("directModeling.checkingFeature")}</p>{edgeActions}</div>;
  const axis = face.axis.toUpperCase();
  const cancel = () => {
    setDistance(String(operation === "hole" ? previewDistance * 2 : previewDistance));
    setAngle("0");
    onCancel();
  };
  const rotationAxis = face.axis === "x" ? "Z" : "X";
  const visibleInspection = inspection?.shape === shape && !hasPreview ? inspection : null;

  return (
    <section className="direct-modeling-manipulator" aria-label={t("directModeling.direct")}>
      <strong>{t("directModeling.faceLabel", { name: shape?.name ?? "Selected object", axis })}</strong>
      {edgeActions}
      {shape?.importedMesh?.brepStep ? (
        <div className="direct-modeling-inspection">
          <button type="button" disabled={hasPreview || visibleInspection?.status === "running"} onClick={inspectFeatures}>
            {t("directModeling.inspectFeatures")}
          </button>
          {visibleInspection?.status === "running" ? <p role="status">{t("directModeling.inspectFeaturesRunning")}</p> : null}
          {visibleInspection?.status === "done" ? (
            visibleInspection.result.ok ? (
              <div role="status">
                <p>{t("directModeling.inspectFeaturesResult")}</p>
                <ul>{visibleInspection.result.features.map((feature, index) => (
                  <li key={index}>{featureDescription(feature)} {t("directModeling.featureTopology", { faces: feature.faces.length, edges: feature.edges.length })}</li>
                ))}</ul>
              </div>
            ) : <p role="status">{t("directModeling.inspectFeaturesUnsupported")} {visibleInspection.result.reason}</p>
          ) : null}
          {visibleInspection?.status === "error" ? <p role="alert">{t("directModeling.inspectFeaturesError")} {visibleInspection.message}</p> : null}
        </div>
      ) : null}
      <div className="direct-modeling-operation-switch">
        {!editableFeature ? <>
          <button type="button" className={operation === "move" ? "active" : ""} onClick={() => onOperationChange("move")}>Move</button>
          <button type="button" className={operation === "rotate" ? "active" : ""} onClick={() => onOperationChange("rotate")}>Rotate face</button>
          <button type="button" className={operation === "extend" ? "active" : ""} onClick={() => onOperationChange("extend")}>Extend face</button>
        </> : null}
        {editableFeature ? <button type="button" className={operation === editableFeature ? "active" : ""} onClick={() => onOperationChange(editableFeature)}>{t(editableFeature === "chamfer" ? "directModeling.resizeChamfer" : editableFeature === "fillet" ? "directModeling.resizeFillet" : editableFeature === "hole" ? "directModeling.resizeHole" : "directModeling.resizePocket")}</button> : null}
      </div>
      {operation === "chamfer" || operation === "fillet" || operation === "hole" || operation === "pocket" ? (
        <>
        <label>
          {t(operation === "chamfer" ? "directModeling.chamferWidth" : operation === "fillet" ? "directModeling.filletRadius" : operation === "hole" ? "directModeling.holeDiameter" : "directModeling.pocketDepth")}
          <input
            type="text"
            inputMode="decimal"
            value={distance}
            onChange={(event) => {
              const value = event.currentTarget.value;
              setDistance(value);
              const parsed = parseMeasurementInput(value);
              if (Number.isFinite(parsed)) onEdgeTreatmentPreview(operation === "hole" ? parsed / 2 : parsed);
            }}
          />
        </label>
        {operation === "fillet" || operation === "hole" ? <p>{t("directModeling.dragFeatureHint")}</p> : null}
        </>
      ) : operation === "rotate" ? (
        <>
          <label>
            Angle around {rotationAxis} axis (deg)
            <input
              type="text"
              inputMode="decimal"
              value={angle}
              onChange={(event) => setAngleValue(event.currentTarget.value)}
            />
          </label>
          <input
            aria-label="Rotate face preview"
            type="range"
            min="-45"
            max="45"
            step="0.1"
            value={Number.isFinite(numericAngle) ? numericAngle : 0}
            onChange={(event) => setAngleValue(event.currentTarget.value)}
          />
        </>
      ) : operation === "extend" ? (
        <>
          <label>
            Extend along face normal (mm)
            <input
              type="text"
              inputMode="decimal"
              value={distance}
              onChange={(event) => setDistanceAndExtend(event.currentTarget.value)}
            />
          </label>
          <input
            aria-label="Extend face preview"
            type="range"
            min="-50"
            max="50"
            step="0.1"
            value={Number.isFinite(numericDistance) ? numericDistance : 0}
            onChange={(event) => setDistanceAndExtend(event.currentTarget.value)}
          />
        </>
      ) : (
        <>
          <label>
            {t("directModeling.moveNormal")}
            <input
              type="text"
              inputMode="decimal"
              value={distance}
              onChange={(event) => setValue(event.currentTarget.value)}
            />
          </label>
          <input
            aria-label={t("directModeling.dragPreview")}
            type="range"
            min="-50"
            max="50"
            step="0.1"
            value={Number.isFinite(numericDistance) ? numericDistance : 0}
            onChange={(event) => setValue(event.currentTarget.value)}
          />
        </>
      )}
      {error ? <p role="alert">{error}</p> : null}
      <div>
        <button type="button" onClick={cancel}>{t("directModeling.cancel")}</button>
        <button type="button" disabled={!shape || !hasPreview || Boolean(error)} onClick={onApply}>{t("directModeling.apply")}</button>
      </div>
    </section>
  );
}
