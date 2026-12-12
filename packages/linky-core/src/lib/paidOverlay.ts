export type PaidOverlayPhase = "sending" | "done";
export interface PaidOverlayContact {
  name: string | null;
  npub: string | null;
}
export interface PaidOverlayDetails {
  direction: "in" | "out";
  amountSat?: number | null;
  contact?: PaidOverlayContact | null;
}
export const paidOverlayContact = (
  contact: { name?: unknown; npub?: unknown } | null | undefined,
): PaidOverlayContact | null => {
  if (!contact) return null;
  const name = String(contact.name ?? "").trim() || null;
  const npub = String(contact.npub ?? "").trim() || null;
  return name === null && npub === null ? null : { name, npub };
};
