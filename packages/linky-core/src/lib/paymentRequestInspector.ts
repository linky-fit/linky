import type { PaymentRequestId as ReqId } from "@linky-fit/linkshu/payment-request";
import * as INS from "../inspector/inspector";
const emit = (
  channel: "app.log" | "cashu",
  tag: string,
  summary: string,
  req: ReqId | null,
  mint: string | null,
  op: string | null,
  payload: unknown,
) => {
  if (!INS.getInspectorEmissionEnabled()) return;
  const links = {
    ...(req === null ? {} : { paymentRequest: req }),
    ...(op === null ? {} : { operation: op }),
  };
  const ctx = mint === null ? {} : { context: { mint } };
  INS.reportInspectorRows([
    { at: Date.now(), channel, tag, summary, links, ...ctx, payload },
  ]);
};
export const reportPaymentRequestPlanned = (a: {
  readonly requestId: ReqId | null;
  readonly amount: number;
  readonly plan: string;
  readonly fee: number | null;
  readonly mint: string | null;
  readonly sourceMint: string | null;
  readonly addsMint: boolean;
  readonly acceptedMints: ReadonlyArray<string>;
}): void => {
  const s = `pay ${a.amount} sat request: ${a.plan}`;
  emit("app.log", "paymentRequest.planned", s, a.requestId, a.mint, null, a);
};
export const reportPaymentRequestLightningMove = (a: {
  readonly requestId: ReqId | null;
  readonly sourceMint: string;
  readonly targetMint: string;
  readonly moveAmount: number;
  readonly outcome: "moved" | "failed";
  readonly operationId: string | null;
  readonly feePaid: number | null;
  readonly detail: string | null;
}): void => {
  const s = `request move ${a.moveAmount} sat ${a.outcome}`;
  emit(
    "cashu",
    "paymentRequest.lightningMove",
    s,
    a.requestId,
    a.targetMint,
    a.operationId,
    a,
  );
};
export const reportPaymentRequestDelivery = (a: {
  readonly requestId: ReqId | null;
  readonly transport: "nostr" | "post";
  readonly outcome: "delivered" | "queued" | "failed";
  readonly operationId: string;
  readonly amount: number;
  readonly mint: string;
  readonly detail: string | null;
}): void => {
  const s = `request payload over ${a.transport} ${a.outcome}`;
  emit(
    "app.log",
    "paymentRequest.delivery",
    s,
    a.requestId,
    a.mint,
    a.operationId,
    a,
  );
};
