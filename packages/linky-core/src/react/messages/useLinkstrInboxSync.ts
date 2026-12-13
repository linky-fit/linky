import * as LS from "@linky-fit/linkstr";
import * as LR from "@linky-fit/linkstr-react";
import type { AppliedBankPaymentOfferSnapshot as Snap } from "@linky-fit/proxy-payment";
import type React from "react";
import { useEffect, useRef } from "react";
import { reportAppLog } from "../../inspector/appLog";
import { isBlockedPubkey as isBlockedIn } from "../../lib/blockList";
import * as CI from "../../lib/chatInbox";
import * as CId from "../../lib/contactIdentity";
import * as ICI from "../../lib/inboxContactIndex";
import * as IN from "../../lib/inboxNotifications";
import * as RI from "../../lib/reactionInbox";
import * as SI from "../../lib/seenReceiptInbox";
import * as SW from "../../lib/storeWrite";
import type { KeyValuePort } from "../../platform/ports";
import type * as AT from "../../types/appTypes";
import * as Storage from "../../utils/storage";
import { nowSeconds } from "../../utils/time";
import { useLatest } from "../useLatest";

type O1 = "identitySinceSec" | "isBlockedPubkey" | "messages";
type O2 = "visibleSinceSec" | "resolveContactId" | "findContactId" | "nowSec";
type O3 =
  | "findContact"
  | "knownReactionKeys"
  | "myPubkey"
  | "reactions"
  | "state";
type Out = Promise<SW.WriteOutcome>;
type OfferEv = LS.BankOfferInboxEvent;
type CtxAll = CI.ChatInboxContext &
  RI.ReactionInboxContext &
  SI.SeenReceiptInboxContext &
  IN.InboxNotificationsContext;
type Params = Omit<CtxAll, O1 | O2 | O3> & {
  applyAppMessage: (ev: LS.AppMessageReceived, del: LS.InboxDelivery) => Out;
  applyBankPaymentOfferSnapshot: (ev: OfferEv) => readonly Snap[];
  contacts: readonly ICI.InboxContactRowLike[];
  currentNsec: string | null;
  enabled: boolean;
  kv: KeyValuePort;
  messagesVisibleSinceSec: number | null;
  latestMessages: () => readonly AT.LocalNostrMessage[];
  nostrMessagesLocal: readonly AT.LocalNostrMessage[];
  knownReactionKeysRef: React.MutableRefObject<Set<string>>;
  nostrReactionsLocal: readonly AT.LocalNostrReaction[];
};
type Idx = { c: Params["contacts"] | null; m: Map<string, IN.InboxContact> };
const ownSnap = (e: OfferEv) => e._tag === "OwnBankOfferSnapshotConfirmed";
const swAt = Storage.getInitialNostrIdentitySwitchedAtSec;
const retryRx = RI.retryDeferredReactions;
const logUnauth = (ev: OfferEv) =>
  reportAppLog({
    tag: "bankOffer.snapshotNotAuthorized",
    summary: "Bank offer snapshot lacks matching authorization",
    links: { rumor: ev.snapshotId, offer: ev.offerId },
    payload: { status: ev.status },
  });
export const useLinkstrInboxSync = (p: Params) => {
  const setHandler = LR.useAtomSet(LR.wrapInboxHandlerAtom);
  LR.useAtomMount(LR.wrapInboxAtom);
  const { currentNsec, enabled, nostrMessagesLocal: msgs } = p;
  const myPub = currentNsec
    ? (LS.identityFromNsec(currentNsec.trim())?.pubkey ?? null)
    : null;
  const rxRef = useRef(RI.createReactionInboxSessionState());
  const sinceRef = useRef<number | null>(null);
  const idxRef = useRef<Idx>({ c: null, m: new Map() });
  const build = (me: LS.Pubkey): CtxAll => {
    const findContact = (pk: string): IN.InboxContact | null => {
      if (idxRef.current.c !== p.contacts) {
        idxRef.current = {
          c: p.contacts,
          m: ICI.buildContactIndex(p.contacts),
        };
      }
      const hex = CId.normalizePubkeyHex(pk);
      return (hex && idxRef.current.m.get(hex)) || null;
    };
    const cidOf = (pk: string) => findContact(pk)?.id ?? null;
    return {
      ...p,
      identitySinceSec: sinceRef.current,
      isBlockedPubkey: (pk: string) => isBlockedIn(p.kv, pk),
      messages: p.latestMessages(),
      visibleSinceSec: p.messagesVisibleSinceSec,
      resolveContactId: cidOf,
      findContactId: cidOf,
      findContact,
      nowSec: nowSeconds(),
      knownReactionKeys: p.knownReactionKeysRef.current,
      myPubkey: me,
      reactions: p.nostrReactionsLocal,
      state: rxRef.current,
    };
  };
  const dispatch = (ev: LS.WrapInboxEvent, del: LS.InboxDelivery): Out => {
    if (!enabled || myPub === null) return SW.FOR_NOW;
    const ctx = build(myPub);
    const cut = sinceRef.current;
    const peerCid = (pk: string) =>
      ctx.findContact(pk)?.id ?? CId.buildUnknownContactId(pk);
    switch (ev._tag) {
      case "ReactionAdded":
      case "OwnReactionConfirmed":
      case "ReactionRetracted":
      case "OwnRetractionConfirmed":
        return RI.processReactionInboxEvent(ev, ctx);
      case "ChatMessageReceived": {
        const h = CI.applyChatMessageReceived(ev, ctx);
        if (!h.inserted) return h.written;
        const rx = retryRx(build(myPub));
        if (del === "live") IN.notifyInsertedChatMessage(h.inserted, ctx);
        return SW.allWrites([h.written, rx]);
      }
      case "OwnChatMessageConfirmed":
        return CI.applyOwnChatMessageConfirmed(ev, ctx);
      case "ChatMessageDeleted":
      case "OwnChatMessageDeletionConfirmed":
        return CI.applyChatMessageDeletion(ev, ctx);
      case "PaymentNoticeReceived": {
        if (ctx.isBlockedPubkey(ev.from)) return SW.FOR_NOW;
        if (cut !== null && ev.sentAt < cut) return SW.NO_WRITE;
        const cid = peerCid(ev.from);
        if (cid) IN.handlePaymentNoticeReceived(ev, cid, del, ctx);
        return SW.NO_WRITE;
      }
      case "BankOfferSnapshotReceived":
      case "OwnBankOfferSnapshotConfirmed": {
        if (cut !== null && ev.sentAt < cut) return SW.NO_WRITE;
        const peer = ownSnap(ev) ? ev.to : ev.from;
        if (ctx.isBlockedPubkey(peer)) return SW.FOR_NOW;
        const cid = peerCid(peer);
        if (!cid) return SW.NO_WRITE;
        const acc = p.applyBankPaymentOfferSnapshot(ev);
        if (!acc.length) return (logUnauth(ev), SW.FOR_NOW);
        const bm = { contactId: cid, delivery: del, peerPubkey: peer };
        for (const { event: e, offer: o } of acc) {
          const isOutgoing = o.offererPublicKey === myPub;
          const m = { ...bm, isOutgoing, isSelfAuthored: ownSnap(e) };
          IN.notifyBankOfferSnapshot(o, m, ctx);
        }
        return SW.FOR_NOW;
      }
      case "SeenReceiptReceived":
        return SI.applySeenReceiptReceived(ev, ctx);
      case "OwnSeenReceiptConfirmed":
        return SI.applyOwnSeenReceiptConfirmed(ev, ctx);
      case "AppMessageReceived":
        return p.applyAppMessage(ev, del);
      case "WrapDropped":
        return SW.NO_WRITE;
    }
  };
  const ref = useLatest({ build, dispatch, kv: p.kv });
  useEffect(() => {
    if (!enabled || !currentNsec || myPub === null) return;
    rxRef.current = RI.createReactionInboxSessionState();
    const { kv } = ref.current;
    const src = Storage.getInitialNostrIdentitySource(kv);
    sinceRef.current = src === "custom" ? swAt(kv) : null;
    setHandler({
      since: LS.UnixSeconds.make(nowSeconds() - 3 * 86400),
      onEvent: async (ev, del) => {
        const r = await ref.current.dispatch(ev, del);
        if (!r.ok) throw new Error(r.error);
        return r.forNow ? "for-now" : undefined;
      },
    });
    return () => setHandler(null);
  }, [currentNsec, enabled, myPub, ref, setHandler]);
  useEffect(() => {
    if (myPub) void retryRx(ref.current.build(myPub));
  }, [msgs, myPub, ref]);
};
