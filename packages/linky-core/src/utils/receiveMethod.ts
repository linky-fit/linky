import { Option, Schema } from "effect";
import type { I18nKey } from "../i18n/index";

export const RECEIVE_METHODS = ["cashu", "universal", "lightning"] as const;

export type ReceiveMethod = (typeof RECEIVE_METHODS)[number];

export const DEFAULT_RECEIVE_METHOD: ReceiveMethod = "universal";

const ReceiveMethodSchema = Schema.Literals(RECEIVE_METHODS);

export const parseReceiveMethod = (
  value: string | null | undefined,
): ReceiveMethod | null =>
  Option.getOrNull(
    Schema.decodeUnknownOption(ReceiveMethodSchema)((value ?? "").trim()),
  );

export const RECEIVE_METHOD_LABEL_KEYS: Record<ReceiveMethod, I18nKey> = {
  cashu: "topupQrModeCashu",
  universal: "topupQrModeUniversal",
  lightning: "topupQrModeLightning",
};

export const RECEIVE_METHOD_HINT_KEYS: Record<ReceiveMethod, I18nKey> = {
  cashu: "receiveMethodCashuHint",
  universal: "receiveMethodUniversalHint",
  lightning: "receiveMethodLightningHint",
};

/** What a receive QR shows: a receive method, or the Cashu request as a NUT-16 animation. */
export type ReceiveQrMode = ReceiveMethod | "animated-cashu";

const RECEIVE_QR_CYCLE: readonly ReceiveQrMode[] = [
  "universal",
  "cashu",
  "lightning",
  "animated-cashu",
];

/** The QR modes in the order a tap cycles them, starting at the user's receive method. */
export const receiveQrModes = (
  start: ReceiveMethod,
): readonly ReceiveQrMode[] => {
  const at = RECEIVE_QR_CYCLE.indexOf(start);
  return [...RECEIVE_QR_CYCLE.slice(at), ...RECEIVE_QR_CYCLE.slice(0, at)];
};
