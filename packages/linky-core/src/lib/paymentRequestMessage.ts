import { parseP2pkPubkey } from "@linky-fit/linkshu";
import * as PR from "@linky-fit/linkshu/payment-request";
import { decodeNprofile } from "@linky-fit/linkstr";
import { trimString as tr } from "../utils/validation";
const DECLINE = "linky:req-decline:v1";
export const buildCashuPaymentRequestMessage = PR.encodeNostrPaymentRequest;
const hasNip17 = (tags: ReadonlyArray<ReadonlyArray<string>>) => {
  const nips = tags.filter(([k]) => k === "n").flatMap(([, ...v]) => v);
  return nips.length === 0 || nips.includes("17");
};
export const parseCashuPaymentRequestMessage = (value: string) => {
  const d = PR.decodePaymentRequest(value);
  if (!d || d.nutroot || (d.unit ?? "sat") !== "sat") return null;
  if (d.amount !== null && (!Number.isFinite(d.amount) || d.amount <= 0))
    return null;
  const lockTo =
    d.lock === null
      ? null
      : d.lock.kind === "P2PK" && d.lock.tags.length === 0
        ? parseP2pkPubkey(d.lock.data)
        : undefined;
  if (lockTo === undefined || (d.lock !== null && lockTo === null)) return null;
  const nt =
    d.transports.find(
      (t) =>
        t.type === "nostr" &&
        hasNip17(t.tags) &&
        decodeNprofile(t.target) !== null,
    ) ?? null;
  const np = nt ? decodeNprofile(nt.target) : null;
  const pt = d.transports.find((t) => t.type === "post") ?? null;
  const preferredTransport =
    d.transports.flatMap((t) =>
      t === pt ? ["post" as const] : t === nt ? ["nostr" as const] : [],
    )[0] ?? null;
  return {
    amount: d.amount === null ? null : Math.trunc(d.amount),
    description: d.description,
    encodedRequest: d.encoded,
    lockTo,
    mintUrls: [...d.mints],
    mintsAdvisory: d.mintsAdvisory,
    outsideMintFee:
      d.methods.find((m) => m.method === "bolt11")?.fee ??
      Math.max(0, ...d.methods.map((m) => m.fee)),
    preferredTransport,
    requestId: d.id,
    transportNprofile: np ? nt!.target : null,
    transportPostUrl: pt?.target ?? null,
    transportPubkeyHex: np?.pubkey ?? null,
    transportRelays: np ? [...np.relays] : [],
    unit: "sat" as const,
  };
};
export type CashuPaymentRequestMessageInfo = NonNullable<
  ReturnType<typeof parseCashuPaymentRequestMessage>
>;
export const paymentRequestIdOfPayment = (
  c: string,
): PR.PaymentRequestId | null =>
  PR.decodePaymentRequestPayload(c)?.requestId ?? null;
export const buildLinkyPaymentRequestDeclineMessage = (rid: string) =>
  `${DECLINE}:${tr(rid)}`;
export const parseLinkyPaymentRequestDeclineMessage = (
  v: string,
): { requestRumorId: string | null } | null => {
  const n = tr(v);
  return n.startsWith(`${DECLINE}:`)
    ? { requestRumorId: tr(n.slice(DECLINE.length + 1)) || null }
    : null;
};
