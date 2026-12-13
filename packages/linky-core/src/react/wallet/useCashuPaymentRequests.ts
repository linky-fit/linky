import { decodeNpub, encodeNpub, parsePubkey } from "@linky-fit/linkstr";
import type { ContactId } from "@linky-fit/linksync";
import type { I18nKey } from "../../i18n/index";
import { isCurrentChatPaymentRequest as isCurrReq } from "../../lib/chatPaymentRequestAuthorization";
import { normalizePubkeyHex } from "../../lib/contactIdentity";
import { getMintFeePpk } from "../../lib/mintInfoHelpers";
import { paidOverlayContact } from "../../lib/paidOverlay";
import * as PRM from "../../lib/paymentRequestMessage";
import type { SavedNpubContact } from "../../state/contacts/commands";
import type { ReplyContext } from "../../state/messages/chat";
import { allowTestMintsAtom } from "../../state/session/settings";
import type { PendingCashuPaymentRequest as PendingReq } from "../../state/shell/confirmations";
import { defaultMintAtom } from "../../state/wallet/defaultMint";
import * as Plan from "../../state/wallet/paymentRequestPlan";
import type { OnchainTransferPaymentOptions as OnchainOpts } from "../../state/wallet/walletCommands";
import type * as AT from "../../types/appTypes";
import { formatMintHost, normalizeMintUrl } from "../../utils/mint";
import { normalizeNpubIdentifier } from "../../utils/nostrNpub";
import { nowSeconds } from "../../utils/time";
import { useExclusiveRun, useSetNavIntent } from "../helpers";
import { useLatest } from "../useLatest";
import * as UI from "./paymentUi";
import * as Confirm from "./useCashuPaymentRequestConfirmation";
import { useMintInfoByUrl, useTouchMintInfo } from "./useMintInfo";
import { useRequestMintUrls } from "./useRequestMintUrls";
import { useWalletInventory } from "./useWalletInventory";

type Req = PRM.CashuPaymentRequestMessageInfo;
type Chat = PendingReq["chat"];
type Appr = Confirm.PaymentRequestApproval;
type StartOpts = Pick<
  PendingReq,
  "isPaymentAuthorized" | "onPaid" | "recipientName" | "summary"
>;
interface Params extends Omit<UI.SendingUiParams, "routeKind"> {
  autoPayLimit: number;
  chatMessages: readonly AT.LocalNostrMessage[];
  contacts: readonly AT.ContactRowLike[];
  currentNpub: string | null;
  latestMessages: () => readonly AT.LocalNostrMessage[];
  mainMintUrl: string;
  nostrMessagesLocal: readonly AT.LocalNostrMessage[];
  nostrMessagesRecent: readonly AT.LocalNostrMessage[];
  openChat: (id: ContactId) => void;
  saveNpubContact: (npub: string) => SavedNpubContact | null;
  selectedChatContact: { readonly isUnknownContact?: boolean } | null;
  selectedContact: AT.ContactRowLike | null;
  walletOpRunning: boolean;
}
const PAY_ERR: Partial<Record<string, I18nKey>> = {
  NetworkError: "payNetworkError",
  AuthorizationChanged: "payApprovalChanged",
  MissingIdentity: "profileMissingNpub",
  InvalidContact: "payFailed",
  NoTransport: "paymentRequestNoTransport",
  InsecureTransport: "paymentRequestInsecureTransport",
  LockingUnsupported: "paymentRequestLockUnsupported",
};
const cHex = (c: AT.ContactRowLike) =>
  decodeNpub(normalizeNpubIdentifier(c.npub ?? "") ?? "");
const replyOf = (m: AT.LocalNostrMessage): ReplyContext | null => {
  const replyToId = (m.rumorId ?? "").trim();
  if (!replyToId) return null;
  const rootMessageId = (m.rootMessageId ?? "").trim() || replyToId;
  return { replyToId, rootMessageId, replyToContent: m.content.trim() || null };
};
const hostOf = (url: string | null) => {
  try {
    return url ? new URL(url).hostname || null : null;
  } catch {
    return null;
  }
};
export const useCashuPaymentRequests = (p: Params) => {
  const { setStatus: set, t } = p;
  const reg = UI.useRegistry();
  const cmds = UI.usePaymentsCommands();
  const runExcl = useExclusiveRun();
  const cRef = useLatest(p.contacts);
  const openSaved = useSetNavIntent("openSavedContactNpub");
  const touchMint = useTouchMintInfo();
  const reqMints = useRequestMintUrls(p.mainMintUrl);
  const mintInfo = useMintInfoByUrl();
  const { balances } = useWalletInventory();
  const noStore = () => set(`${t("errorPrefix")}: Cashu storage is not ready`);
  const findHex = (h: string | null) =>
    h ? (cRef.current.find((c) => cHex(c) === h) ?? null) : null;
  const ensureC = (req: Req, open: boolean) => {
    const hex = normalizePubkeyHex(req.transportPubkeyHex);
    const ex = findHex(hex);
    if (!hex || ex?.id) return ex;
    const pk = parsePubkey(hex);
    const saved = pk ? p.saveNpubContact(encodeNpub(pk)) : null;
    if (saved?.created && open) openSaved(saved.npub);
    return saved?.contact ?? null;
  };
  const findMsg = (req: Req, cid: string) => {
    const enc = req.encodedRequest.trim();
    const tid = cid.trim();
    if (!tid || (!req.requestId && !enc)) return null;
    const all = [...p.chatMessages, ...p.nostrMessagesRecent];
    all.push(...p.nostrMessagesLocal);
    const match = (m: AT.LocalNostrMessage) => {
      const ok = m.contactId.trim() === tid && m.direction.trim() === "in";
      if (!ok || !(m.rumorId ?? "").trim()) return false;
      const x = PRM.parseCashuPaymentRequestMessage(m.content);
      if (!x) return false;
      return req.requestId
        ? x.requestId === req.requestId
        : x.encodedRequest.trim() === enc;
    };
    return all.reverse().find(match) ?? null;
  };
  const pay = async (rev: Confirm.ReviewedCashuPaymentRequest) => {
    const { chat, onPaid, quote: q, recipientDiffers: diff, request: r } = rev;
    if (!cmds) return noStore();
    if (q._tag === "Lightning" && q.addsMint)
      touchMint(q.targetMint, nowSeconds());
    const useChat = chat !== null && !diff;
    const nostr = r.preferredTransport === "nostr";
    const rec = !nostr ? null : useChat ? chat.contact : ensureC(r, !onPaid);
    if (!rec && r.transportPostUrl === null)
      return set(t("paymentRequestUnknownContact"));
    const msg = useChat ? chat.message : rec?.id ? findMsg(r, rec.id) : null;
    const contact = paidOverlayContact(rec);
    p.showPaymentSending({ direction: "out", amountSat: q.amount, contact });
    const auth = rev.isPaymentAuthorized;
    const replyContext = msg ? replyOf(msg) : null;
    const reqArgs = { request: r, quote: q, recipient: rec, replyContext };
    const authArg = auth ? { isPaymentAuthorized: auth } : {};
    const out = await cmds.payPaymentRequest({ ...reqArgs, ...authArg });
    p.dismissPaymentSending();
    if (out._tag === "Paid") {
      const fb = hostOf(r.transportPostUrl) || r.description || t("appTitle");
      const name = (rec?.name ?? "").trim() || fb;
      const k = out.queued ? "paidQueuedTo" : "paidSentTo";
      UI.showPaid(p, out.receipt.amount, k, { name, contact });
      p.rememberFirstPayment();
      if (onPaid) onPaid();
      else if (out.contactId) p.openChat(out.contactId);
    } else if (out._tag === "Failed") {
      const amt = q._tag === "Lightning" ? q.moveAmount : q.amount;
      const pts = p.formatDisplayedAmountParts(amt);
      if (out.movedTo !== null) {
        const host = formatMintHost(out.movedTo);
        set(UI.paymentCopy(t("paymentRequestMovedNotPaid"), pts, host));
      } else {
        const d = `${t("payFailed")}: ${out.detail}`;
        set(out.insufficient ? t("payInsufficient") : d);
      }
    } else {
      const k = PAY_ERR[out._tag];
      if (k) set(t(k));
    }
  };
  const conf = Confirm.useCashuPaymentRequestConfirmation({
    autoPayLimit: p.autoPayLimit,
    cashuIsBusy: p.walletOpRunning,
    pay,
    quote: async (req, amt) =>
      cmds ? cmds.quotePaymentRequest(req, amt) : (noStore(), null),
    reportUnpayable: (o) => {
      if (o._tag === "Insufficient" || o._tag === "NeedsMintMove")
        return p.reportShortfall(o);
      const fb = t(PAY_ERR[o._tag] ?? "payNetworkError");
      set(o._tag === "Failed" ? `${t("payFailed")}: ${o.detail}` : fb);
    },
  });
  const start = (
    request: Req,
    chat: Chat,
    approval: Appr,
    opts: StartOpts = {},
  ) =>
    runExcl(async () => {
      if (p.walletOpRunning) return;
      const own = normalizePubkeyHex(decodeNpub(p.currentNpub ?? ""));
      if (own && own === request.transportPubkeyHex) {
        const pts = p.formatDisplayedAmountParts(request.amount ?? 0);
        const msg = UI.paymentCopy(t("paymentRequestSelfPayment"), pts);
        return p.showPaidOverlay(msg);
      }
      const tp = request.transportPubkeyHex;
      if (!tp && !request.transportPostUrl)
        return set(t("paymentRequestNoTransport"));
      const cPk = chat ? decodeNpub(chat.contact.npub ?? "") : null;
      const diff = chat !== null && tp !== null && tp !== cPk;
      const found = (findHex(normalizePubkeyHex(tp))?.name ?? "").trim();
      const name = opts.recipientName || found;
      const base = { request, chat, recipientDiffers: diff, approval, ...opts };
      const extra = name ? { recipientName: name } : {};
      await conf.reviewCashuPaymentRequest({ ...base, ...extra });
    });
  return {
    canPayCashuRequest: (req: Req) => {
      if (req.lockTo !== null) return false;
      const sendFee = (m: string, a: number) => {
        const fees = mintInfo.get(normalizeMintUrl(m))?.feesJson;
        return Plan.sendFeeAllowance(getMintFeePpk(fees), a);
      };
      const a0 = { amount: req.amount ?? 1, acceptedMints: req.mintUrls };
      const a1 = { allowTestMints: reg.get(allowTestMintsAtom), balances };
      const dm = reg.get(defaultMintAtom);
      const a2 = { defaultMint: dm, mainMintUrl: p.mainMintUrl };
      const a3 = { userMints: reqMints, sendFee };
      const plan = Plan.planPaymentRequestMint({ ...a0, ...a1, ...a2, ...a3 });
      return plan._tag === "Direct" || plan._tag === "NeedsMintMove";
    },
    closeCashuPaymentRequestConfirmation:
      conf.closeCashuPaymentRequestConfirmation,
    confirmCashuPaymentRequest: () => runExcl(conf.confirmCashuPaymentRequest),
    enterCashuPaymentRequestAmount: (a: number) =>
      runExcl(() => conf.enterCashuPaymentRequestAmount(a)),
    onPayChatPaymentRequest: async (msg: AT.LocalNostrMessage, req: Req) => {
      const sc = p.selectedChatContact;
      if (!sc || sc.isUnknownContact || !p.selectedContact) return;
      const chat = { message: { ...msg }, contact: { ...p.selectedContact } };
      const isPaymentAuthorized = () => {
        const c = cRef.current.find((x) => x.id === chat.contact.id) ?? null;
        const msgs = p.latestMessages();
        return isCurrReq(chat.message, req, chat.contact, msgs, c);
      };
      if (!isPaymentAuthorized()) return set(t("paymentRequestChanged"));
      await start({ ...req }, chat, "tap", { isPaymentAuthorized });
    },
    payCashuPaymentRequest: (req: Req) => start(req, null, "scan"),
    payOnchainTransferPaymentRequest: (r: Req, o: OnchainOpts) =>
      start(r, null, "tap", o),
    pendingCashuPaymentRequestConfirmation:
      conf.pendingCashuPaymentRequestConfirmation,
  };
};
