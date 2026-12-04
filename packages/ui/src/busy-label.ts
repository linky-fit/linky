import type { ReactNode } from "react";
import { Platform } from "react-native";

/**
 * A native label of `text` for a control that sets `aria-busy`: Android
 * builds its description from the label and "busy", and when that comes out
 * empty it keeps the last one, so an unlabelled button stays "busy" once idle.
 */
export const busyControlLabel = (text: ReactNode): { "aria-label"?: string } =>
  Platform.OS !== "web" &&
  (typeof text === "string" || typeof text === "number")
    ? { "aria-label": String(text) }
    : {};
