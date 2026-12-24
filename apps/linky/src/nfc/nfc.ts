import type { Translate } from "@linky-fit/linky-core/i18n/index";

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

export type NfcReadResult =
  | { readonly status: "success"; readonly url: string }
  | {
      readonly status: Exclude<NfcWriteStatus, "success">;
      readonly message?: string;
    };

// Only iPhone needs an in-app reader. Android already opens the link from the tag.
export const canReadNfc = (): boolean => false;
export const readNfcTag: (t: Translate) => Promise<NfcReadResult> = () =>
  Promise.resolve({ status: "unsupported" });
export const cancelNfcRead = (): void => {};

export const canWriteNfc = (): boolean => false;

/** Writes a profile or token link to the next tag held to the phone. */
export const writeNfcUri: (
  url: string,
  replacing: string | null,
  t: Translate,
) => Promise<NfcWriteResult> = () => Promise.resolve({ status: "unsupported" });

export const cancelNfcWrite = (): void => {};

/** Android's reader mode is on, and the app shows its own waiting dialog; iOS shows the system's sheet and never calls this. */
export const onNfcWriteArmed: (listener: () => void) => () => void =
  () => () => {};
