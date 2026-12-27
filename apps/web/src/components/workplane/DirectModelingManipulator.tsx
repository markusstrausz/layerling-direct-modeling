"use client";

import type { DirectFaceSelection } from "@/lib/directModeling";
import type { WorkplaneShape } from "@/types/layerling";
import { useEffect, useState } from "react";
import { t } from "@/lib/i18n";
import { useLanguage } from "@/lib/useLanguage";

export function DirectModelingManipulator({
  shape,
  face,
  error,
  previewDistance,
  hasPreview,
  operation,
  previewAngle,
  onPreview,
  onOperationChange,
  onAnglePreview,
  onExtendPreview,
  onApply,
  onCancel,
  onChamfer,
  onFillet,
}: {
  shape: WorkplaneShape | null;
  face: DirectFaceSelection | null;
  error: string | null;
  previewDistance: number;
  hasPreview: boolean;
  operation: "move" | "rotate" | "extend";
  previewAngle: number;
  onPreview: (distance: number) => void;
  onOperationChange: (operation: "move" | "rotate" | "extend") => void;
  onAnglePreview: (angle: number) => void;
  onExtendPreview: (distance: number) => void;
  onApply: () => void;
  onCancel: () => void;
  onChamfer: () => void;
  onFillet: () => void;
}) {
  useLanguage();
  const [distance, setDistance] = useState("0");
  const [angle, setAngle] = useState("0");
  useEffect(() => setDistance(String(previewDistance)), [previewDistance]);
  useEffect(() => setAngle(String(previewAngle)), [previewAngle]);
  const setValue = (value: string) => {
    setDistance(value);
    const parsed = Number(value);
    if (Number.isFinite(parsed)) onPreview(parsed);
  };
  const setAngleValue = (value: string) => {
    setAngle(value);
    const parsed = Number(value);
    if (Number.isFinite(parsed)) onAnglePreview(parsed);
  };
  const setDistanceAndExtend = (value: string) => {
    setDistance(value);
    const parsed = Number(value);
    if (Number.isFinite(parsed)) onExtendPreview(parsed);
  };

  const edgeActions = (
    <div className="direct-modeling-edge-actions">
      <button type="button" onClick={onFillet}>{t("editor.tool.fillet")}</button>
      <button type="button" onClick={onChamfer}>{t("editor.tool.chamfer")}</button>
    </div>
  );
  if (!face) return <div className="direct-modeling-help"><p>{t("directModeling.pickFace")}</p>{edgeActions}</div>;
  const axis = face.axis.toUpperCase();
  const cancel = () => {
    setDistance("0");
    setAngle("0");
    onCancel();
  };
  const rotationAxis = face.axis === "x" ? "Z" : face.axis === "y" ? "X" : "Y";

  return (
    <section className="direct-modeling-manipulator" aria-label={t("directModeling.direct")}>
      <strong>{t("directModeling.faceLabel", { name: shape?.name ?? "Selected object", axis })}</strong>
      {edgeActions}
      <div className="direct-modeling-operation-switch">
        <button type="button" className={operation === "move" ? "active" : ""} onClick={() => onOperationChange("move")}>Move</button>
        <button type="button" className={operation === "rotate" ? "active" : ""} onClick={() => onOperationChange("rotate")}>Rotate face</button>
        <button type="button" className={operation === "extend" ? "active" : ""} onClick={() => onOperationChange("extend")}>Extend face</button>
      </div>
      {operation === "rotate" ? (
        <>
          <label>
            Angle around {rotationAxis} axis (deg)
            <input
              type="number"
              min="-45"
              max="45"
              step="0.1"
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
            value={Number.isFinite(Number(angle)) ? Number(angle) : 0}
            onChange={(event) => setAngleValue(event.currentTarget.value)}
          />
        </>
      ) : operation === "extend" ? (
        <>
          <label>
            Extend along face normal (mm)
            <input
              type="number"
              step="0.1"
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
            value={Number.isFinite(Number(distance)) ? Number(distance) : 0}
            onChange={(event) => setDistanceAndExtend(event.currentTarget.value)}
          />
        </>
      ) : (
        <>
          <label>
            {t("directModeling.moveNormal")}
            <input
              type="number"
              step="0.1"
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
            value={Number.isFinite(Number(distance)) ? Number(distance) : 0}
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
