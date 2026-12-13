import { PaymentRequestId } from "@linky-fit/linkshu/payment-request";
import { OutboxRef, type Pubkey } from "@linky-fit/linkstr";
import * as LR from "@linky-fit/linkstr-react";
import * as Sync from "@linky-fit/linksync";
import * as OT from "@linky-fit/onchain-transfer";
import { Cause, Exit } from "effect";
import { useEffect } from "react";
import { reportAppLog } from "../../inspector/appLog";
import type { OnchainOperator as Op } from "../../lib/onchainOperator";
import * as T from "../../lib/onchainTransfers";
import * as PRM from "../../lib/paymentRequestMessage";
import * as PRS from "../../lib/paymentRequestStatus";
import { runWrite } from "../../lib/storeWrite";
import { currentNpubAtom } from "../../state/session/session";
import * as OC from "../../state/wallet/onchainConfig";
import * as OTA from "../../state/wallet/onchainTransfers";
import { walletCommandsAtom } from "../../state/wallet/walletCommands";
import { formatMiddleDots } from "../../utils/formatting";
import { nowSeconds } from "../../utils/time";
import { useSaveNpubContact } from "../contacts/useSaveNpubContact";
import { useDisplayAmounts } from "../displayAmounts";
import { useRegistry } from "../helpers";
import { useSetStatus } from "../shell";
import * as LS from "../useLinksync";
import { useTranslation } from "../useTranslation";
import { useOwnNprofile } from "./useOwnNprofile";

type P = Parameters<typeof reportAppLog>[0]["payload"];
type Tr = T.OnchainTransferView;
type Cfg = OT.OnchainConfig;
type Tid = Sync.OnchainTransferId;
const trA = OTA.onchainTransfersAtom;
const paidA = OTA.paidOnchainSendIdsAtom;
const UNAVAIL: OC.OnchainConfigState = { status: "unavailable" };
const tLog = (id: string, tag: string, s: string, p: P, r?: string) => {
  const b = { onchainTransfer: id, paymentRequest: id };
  const links = r ? { ...b, rumor: r } : b;
  const tg = `onchainTransfer.${tag}`;
  reportAppLog({ tag: tg, summary: s, links, payload: p });
};
export const useOnchainTransfersSync = (op: Op | null): void => {
  const recs = LS.useOnchainTransferRecords();
  const txs = LS.useTransactionRecords();
  const set = LR.useAtomSet(trA);
  useEffect(() => {
    if (!op) return;
    const paidAtSec = PRS.paidAtSecByRequestId(txs);
    const h = { paidAtSec, received: PRS.receivedSatByRequestId(txs) };
    set(recs.flatMap((r) => T.onchainTransferView(r, op.pubkey, h) ?? []));
  }, [op, recs, set, txs]);
  useEffect(() => () => set(null), [set]);
};
export const useOnchainConfig = (op: Op | null): OC.OnchainConfigState => {
  const st = LR.useAtomValue(OC.onchainConfigAtom);
  if (!op) return UNAVAIL;
  if (LR.AsyncResult.isSuccess(st)) return st.value;
  return LR.AsyncResult.isFailure(st) ? UNAVAIL : { status: "loading" };
};
interface CmdOpts {
  readonly openChat: (id: Sync.ContactId) => void;
  readonly openTransfer: (id: Tid) => void;
  readonly rememberPaidSends?: boolean;
}
export const useOnchainTransferCommands = (op: Op | null, opt: CmdOpts) => {
  const reg = useRegistry();
  const { enqueueOutbox } = LR.useLinkstrCommands();
  const { formatDisplayedAmountText: fmt } = useDisplayAmounts();
  const ownNp = useOwnNprofile(LR.useAtomValue(currentNpubAtom));
  const saveC = useSaveNpubContact();
  const setStatus = useSetStatus();
  const { t } = useTranslation();
  const transfers = LS.useOnchainTransfersRepository();
  const rem = opt.rememberPaidSends ?? false;
  const abort = (m: string): false => (setStatus(m), false);
  const fail = (d: string) => abort(`${t("errorPrefix")}: ${d}`);
  const send = async (pk: Pubkey, msg: OT.OnchainTransferMessage) => {
    const draft = OT.onchainTransferChannel.draft(pk, msg);
    const ref = OutboxRef.make(`onchainTransfer:${msg.type}:${msg.transferId}`);
    const opMsg = { _tag: "appMessage" as const, draft };
    const exit = await enqueueOutbox({ op: opMsg, ref });
    if (Exit.isSuccess(exit)) return exit.value.rumorId;
    fail(Cause.pretty(exit.cause));
    return null;
  };
  type SendTr = Pick<Tr, "id" | "amount" | "sendAmount" | "payoutAddress">;
  const paySend = (tr: SendTr, cfg: Cfg) => {
    if (!op || tr.payoutAddress === null) return;
    const raw = T.onchainSendPaymentRequest(tr, cfg.mintUrl, op.pubkey);
    const req = PRM.parseCashuPaymentRequestMessage(raw);
    if (!req) return setStatus(t("onchainTransferRequestFailed"));
    const sum = `Paying the on-chain operator ${tr.sendAmount} sat for the transfer`;
    tLog(tr.id, "sendTapped", sum, { amount: tr.sendAmount });
    const summary = t("onchainSendConfirmSummary").replace(
      "{amount}",
      fmt(tr.amount),
    );
    const isPaymentAuthorized = () => {
      if (rem && reg.get(paidA).includes(tr.id)) return false;
      const row = (reg.get(trA) ?? []).find((x) => x.id === tr.id);
      return !row || T.isOnchainSendUnpaid(row);
    };
    const onPaid = () => {
      if (rem) reg.set(paidA, [...reg.get(paidA), tr.id]);
      const w = transfers.update(tr.id, { sentAtSec: nowSeconds() });
      void runWrite(w).then((o) => !o.ok && fail(o.error));
    };
    const recipientName = formatMiddleDots(tr.payoutAddress, 20);
    const opts = { isPaymentAuthorized, recipientName, summary, onPaid };
    const wCmd = reg.get(walletCommandsAtom)?.read();
    void wCmd?.payOnchainTransferPaymentRequest(req, opts);
  };
  return {
    contactSupport: (tid: Tid | null) => {
      if (!op) return;
      const cid = saveC(op.npub)?.contact.id ?? null;
      const links = tid === null ? {} : { onchainTransfer: tid };
      const summary =
        "The user opened the support chat from an on-chain transfer";
      const tag = "onchainTransfer.supportOpened";
      reportAppLog({ tag, summary, links, payload: { opened: cid !== null } });
      if (cid !== null) opt.openChat(cid);
    },
    requestOnchainTransfer: async (d: T.NewOnchainTransferDraft, cfg: Cfg) => {
      if (!op || T.newOnchainTransferProblem(d, cfg) !== null) return false;
      const operator = op.pubkey;
      const id = Sync.createId<"OnchainTransfer">();
      let userPaymentRequest: string | null = null;
      if (d.direction === "receive") {
        if (!ownNp) return abort(t("profileMissingNpub"));
        const requestId = PaymentRequestId.make(id);
        const a = { amount: null, mintUrls: [cfg.mintUrl], requestId };
        const reqArgs = { ...a, recipientNprofile: ownNp };
        userPaymentRequest = PRM.buildCashuPaymentRequestMessage(reqArgs);
      }
      const p0 = { draft: d, config: cfg, id, nowSec: nowSeconds(), operator };
      const planned = T.planOnchainTransfer({ ...p0, userPaymentRequest });
      if (!planned) return abort(t("onchainTransferRequestFailed"));
      const stored = await runWrite(transfers.insert(planned.row));
      if (!stored.ok) return fail(stored.error);
      const rid = await send(operator, planned.request);
      if (!rid) {
        const cancelledAtSec = planned.row.createdAtSec;
        void runWrite(transfers.update(id, { cancelledAtSec }));
        return false;
      }
      const { direction: dir, amount } = d;
      const any = "Requested an on-chain receive of any amount";
      const sum =
        amount === null ? any : `Requested an on-chain ${dir} of ${amount} sat`;
      const { feeBasisPoints: fp, payoutAddress } = planned.request;
      const p0l = { direction: dir, amount, feeBasisPoints: fp };
      tLog(id, "requested", sum, { ...p0l, network: cfg.network }, rid);
      if (dir === "send" && amount !== null) {
        const sendAmount = OT.amountWithServiceFee(amount, fp);
        const pa = payoutAddress ?? null;
        paySend({ id, amount, sendAmount, payoutAddress: pa }, cfg);
      }
      opt.openTransfer(id);
      return true;
    },
    cancelOnchainTransfer: async (tr: Tr) => {
      if (!op || !OT.canUserCancel(tr.phase)) return;
      const msg = { v: 1 as const, type: "cancel" as const, transferId: tr.id };
      const rid = await send(op.pubkey, msg);
      if (!rid) return;
      const upd = transfers.update(tr.id, { cancelledAtSec: nowSeconds() });
      const w = await runWrite(upd);
      if (!w.ok) fail(w.error);
      const sum = `Asked the on-chain operator to cancel the transfer (${tr.phase})`;
      const pl = { phase: tr.phase, direction: tr.direction };
      tLog(tr.id, "cancelSent", sum, pl, rid);
    },
    sendOnchainTransferPayment: (tr: Tr, cfg: Cfg) => {
      if (T.isOnchainSendUnpaid(tr)) paySend(tr, cfg);
    },
  };
};
