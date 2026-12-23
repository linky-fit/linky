export type NfcWriteStatus =
  | "success"
  | "cancelled"
  | "disabled"
  | "busy"
  | "unsupported"
  | "error";

export interface NfcWriteResult {
  readonly status: NfcWriteStatus;
  readonly message?: string;
}

// Browsers get no Web NFC, so the web app writes no tags.

export const canWriteNfc = (): boolean => false;

/** Android waits for the tag in the app's dialog, iOS in the system's sheet, whose text is fixed in the native module. */
export const hasNfcWriteDialog = (): boolean => true;

/** Writes a profile or token link to the next tag held to the phone. */
export const writeNfcUri: (url: string) => Promise<NfcWriteResult> = () =>
  Promise.resolve({ status: "unsupported" });

export const cancelNfcWrite = (): void => {};

/** Android's reader mode is on, and the app shows its own waiting dialog; iOS shows the system's sheet and never calls this. */
export const onNfcWriteArmed: (listener: () => void) => () => void =
  () => () => {};
