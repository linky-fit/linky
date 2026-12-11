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

/** Writes a `nostr://`, `cashu://` or `nostrconnect://` link to the next tag held to the phone. */
export const writeNfcUri: (url: string) => Promise<NfcWriteResult> = () =>
  Promise.resolve({ status: "unsupported" });

export const cancelNfcWrite = (): void => {};

/** Android's reader mode is on, and the app shows its own waiting dialog; iOS shows the system's sheet and never calls this. */
export const onNfcWriteArmed: (listener: () => void) => () => void =
  () => () => {};
