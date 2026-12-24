export type NfcWriteStatus =
  | "success"
  | "cancelled"
  | "disabled"
  | "busy"
  | "unsupported"
  | "error";

export type NfcWriteResult =
  | { readonly status: NfcWriteStatus; readonly message?: string }
  | { readonly status: "occupied"; readonly fingerprint: string }
  | { readonly status: "tooSmall"; readonly capacity: number };

// Browsers get no Web NFC, so the web app writes no tags.

export const canWriteNfc = (): boolean => false;

/** Writes a profile or token link to the next tag held to the phone. */
export const writeNfcUri: (
  url: string,
  replacing: string | null,
) => Promise<NfcWriteResult> = () => Promise.resolve({ status: "unsupported" });

export const cancelNfcWrite = (): void => {};

/** Android's reader mode is on, and the app shows its own waiting dialog; iOS shows the system's sheet and never calls this. */
export const onNfcWriteArmed: (listener: () => void) => () => void =
  () => () => {};
