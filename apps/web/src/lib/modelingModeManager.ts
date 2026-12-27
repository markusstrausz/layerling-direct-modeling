"use client";

import { useState } from "react";

export type ModelingMode = "classic" | "direct";

export function useModelingModeManager() {
  const [mode, setMode] = useState<ModelingMode>("classic");
  return {
    mode,
    isDirect: mode === "direct",
    switchMode: (next: ModelingMode) => setMode(next),
  };
}
