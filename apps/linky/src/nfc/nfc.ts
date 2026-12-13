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

export const canWriteNfc = (): boolean => false;
export const writeNfcUri: (url: string) => Promise<NfcWriteResult> = () =>
  Promise.resolve({ status: "unsupported" });
export const cancelNfcWrite = (): void => {};
export const onNfcWriteArmed: (listener: () => void) => () => void =
  () => () => {};
