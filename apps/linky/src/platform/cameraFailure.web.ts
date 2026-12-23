import type { I18nKey } from "@linky-fit/linky-core/i18n/index";

const errorName = (error: unknown): string =>
  typeof error === "object" && error !== null
    ? String(Reflect.get(error, "name") ?? "")
    : "";

export const isCameraNotAllowed = (error: unknown): boolean =>
  errorName(error) === "NotAllowedError";

/** The copy that says why `getUserMedia` gave no camera. */
export const cameraFailureKey = (error: unknown): I18nKey => {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return isCameraNotAllowed(error) || /permission|denied/i.test(message)
    ? "scanPermissionDenied"
    : "scanCameraError";
};
