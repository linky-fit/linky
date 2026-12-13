import type { ClientId } from "@linky-fit/linkstr";
import type { ContactId } from "@linky-fit/linksync";
import { useLinkstrCommands } from "@linky-fit/linkstr-react";
import { useEffect, useRef } from "react";
import { onMessageJobFailed } from "../../lib/outboxResults";
import { publishCashuMessagePayment as pubPay } from "../../lib/publishCashuMessagePayment";
import type * as AT from "../../types/appTypes";
import { sleep } from "../../utils/time";
import { getUnknownErrorMessage } from "../../utils/unknown";
import { useLatest } from "../useLatest";

export interface TokenMessage {
  amount: number;
  clientId: ClientId;
  contactId: ContactId;
  contactNpub: string;
  mint: string;
  tokenText: string;
}
type Res = { status: "sent" | "queued" } | { status: "failed"; error: string };
export type SendTokenMessage = (m: TokenMessage) => Promise<Res>;
export const RELAY_ACCEPT_WAIT_MS = 10_000;
const SENT = { status: "sent" } as const;
const QUEUED = { status: "queued" } as const;
const fail = (error: string) => ({ status: "failed" as const, error });
const errOf = (e: unknown) => getUnknownErrorMessage(e, "unknown");
const pubErr = (r: { publishErrors: ReadonlyArray<{ error: string }> }) =>
  r.publishErrors[0]?.error ?? null;
export const useSendTokenMessage = (params: {
  appendLocalNostrMessage: AT.AppendLocalNostrMessage;
  currentNpub: string | null;
  logPayStep: (step: string, data?: AT.PaymentLogData) => void;
  nostrMessagesLocal: readonly AT.LocalNostrMessage[];
  updateLocalNostrMessage: AT.UpdateLocalNostrMessage;
}): SendTokenMessage => {
  const cmds = useLinkstrCommands();
  const ref = useLatest(params);
  const queued = useRef(new Set<string>());
  useEffect(() => {
    const onFail = (id: string) => {
      const ms = ref.current.nostrMessagesLocal;
      const c = ms.find((m) => m.id === id)?.clientId;
      if (c !== undefined) queued.current.delete(c);
    };
    return onMessageJobFailed(onFail);
  }, [ref]);
  return async (m) => {
    const [cid, q] = [m.clientId, queued.current];
    const ms = () => ref.current.nostrMessagesLocal;
    const row = () =>
      ms().find((x) => x.direction === "out" && x.clientId === cid);
    const isSent = () => row()?.status === "sent";
    if (isSent()) return SENT;
    if (q.has(cid)) return QUEUED;
    const s = ref.current;
    if (!s.currentNpub) return fail("missing npub");
    q.add(cid);
    const { amount, mint, tokenText: token } = m;
    const batch = { amount, clientId: cid, mint, token, unit: "sat" as const };
    const req = {
      ...s,
      ...cmds,
      batches: [batch],
      contactId: m.contactId,
      contactNpub: m.contactNpub,
      currentNpub: s.currentNpub,
      pendingMessageId: row()?.id ?? null,
    };
    const err = await pubPay(req).then(pubErr, errOf);
    if (err !== null) return (q.delete(cid), fail(err));
    const wait = () => !isSent() && q.has(cid);
    for (let w = 0; w < RELAY_ACCEPT_WAIT_MS && wait(); w += 250)
      await sleep(250);
    return isSent() ? SENT : q.has(cid) ? QUEUED : fail("outbox job failed");
  };
};
