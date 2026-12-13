export const CASHU_TOKEN_STATE_ACCEPTED = "accepted";
export const CASHU_TOKEN_STATE_ERROR = "error";
const STATES = [
  "accepted",
  "error",
  "externalized",
  "issued",
  "pending",
  "reserved",
] as const;
type CashuTokenState = (typeof STATES)[number];
export const normalizeCashuTokenState = (
  value: unknown,
): CashuTokenState | null => {
  const n = String(value ?? "").trim();
  return STATES.find((s) => s === n) ?? null;
};
