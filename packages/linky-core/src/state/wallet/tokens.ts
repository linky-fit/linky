import * as L from "@linky-fit/linkshu";
import * as N from "@linky-fit/linkstr";
import {
  linkstrCommands,
  type LinkstrCommands,
} from "@linky-fit/linkstr-react";
import * as S from "@linky-fit/linksync";
import {
  Array as Arr,
  Cause,
  Exit,
  Option,
  Predicate,
  Result,
  Schema,
} from "effect";
import { normalizePubkeyHex } from "../../lib/contactIdentity";
import { isSpellingOf } from "../../lib/mintSpelling";
import { visibleWalletBalances } from "../../lib/testMintGate";
import { readCashuTokenMemo } from "../../lib/tokenMessageInfo";
import type { ContactIdentityRowLike } from "../../types/appTypes";
import { isHiddenTestMint } from "../../utils/mint";
import { normalizeNpubIdentifier } from "../../utils/nostrNpub";
import { nowSeconds } from "../../utils/time";
import { getUnknownErrorMessage } from "../../utils/unknown";
import { makeLocalId } from "../../utils/validation";
import { linkshuCommandsAtom, type LinkshuCommands } from "../linkshu/commands";
import { chatWritesAtom, type ChatWrites } from "../messages/chatWrites";
import { mapAsync3, platformAtom, tag } from "../platform";
import { currentNsecAtom } from "../session/session";
import { allowTestMintsAtom } from "../session/settings";
import { defaultMintAtom } from "./defaultMint";
import * as MR from "./mintReachability";
import {
  runExclusiveOrBusy as runExcl,
  walletOpsAtom,
  type WalletOps,
} from "./opQueue";
import * as PL from "./paymentLog";
export type TransferUpdateOutcome =
  | { readonly _tag: "Done" }
  | { readonly _tag: "InvalidTransition" | "Failed"; readonly detail: string };
export type RecoverMode = "missing" | "reclaim" | "all";
type StartedOpts = { readonly onStarted?: () => void };
export type TokensDeps = Readonly<{
  allowTestMints: boolean;
  chat: Pick<ChatWrites, "appendLocalNostrMessage" | "updateLocalNostrMessage">;
  defaultMint: string | null;
  currentNsec: string | null;
  isOnline: () => boolean;
  linkshu: Pick<
    LinkshuCommands,
    | "cashuTransferLifecycle"
    | "checkAllCashuTokens"
    | "checkCashuTransfer"
    | "readWalletBalances"
    | "reclaimCashuTokens"
    | "restoreCashuTokens"
    | "sendCashuToken"
  >;
  linkstr: Pick<LinkstrCommands, "enqueueOutbox" | "sendPaymentNotice">;
  logPaymentEvent: PL.PaymentLog["logPaymentEvent"];
  mintReachability: MR.MintReachability;
  ops: Pick<WalletOps, "runExclusiveTask" | "runQueuedTask">;
}>;
const isPk = Schema.is(N.Pubkey);
const decTok = Schema.decodeUnknownResult(N.CashuTokenText);
const errOf = PL.describeCashuError;
const errMsg = (e: unknown) => getUnknownErrorMessage(e, "unknown");
export const restoreCandidates = (
  a: Readonly<{
    allowTestMints: boolean;
    defaultMint: string | null;
    isMintDeleted: (mint: string) => boolean;
    knownMints: readonly string[];
    mainMintUrl: string;
  }>,
): readonly L.MintUrl[] => {
  const parse = (us: readonly string[]) =>
    us.flatMap((u) => {
      const m = L.parseMintUrl(u);
      return m === null ? [] : [m];
    });
  const keep = new Set(parse([a.mainMintUrl, a.defaultMint ?? ""]));
  return [...new Set([...parse(a.knownMints), ...keep])].filter(
    (m) =>
      (keep.has(m) || !a.isMintDeleted(m)) &&
      !isHiddenTestMint(m, a.allowTestMints),
  );
};
export const makeTokensCommands = (d: TokensDeps) => {
  const { linkshu: ls, logPaymentEvent: logEv, ops } = d;
  const lc = ls.cashuTransferLifecycle;
  const upd =
    (
      run: (
        id: string,
      ) => Promise<Result.Result<unknown, { readonly _tag: string }>>,
    ) =>
    async (id: string): Promise<TransferUpdateOutcome> => {
      try {
        const o = await run(id);
        if (Result.isSuccess(o)) return tag("Done");
        const detail = errOf(o.failure);
        return {
          _tag:
            o.failure._tag === "InvalidTransferTransition"
              ? "InvalidTransition"
              : "Failed",
          detail,
        };
      } catch (e) {
        return { _tag: "Failed", detail: errOf(e) };
      }
    };
  const forget = upd(lc.forget);
  const issueToken = (
    { amountSat, memo }: Readonly<{ amountSat: number; memo: string | null }>,
    opts?: StartedOpts,
  ) =>
    runExcl(ops, async () => {
      opts?.onStarted?.();
      try {
        const bal = visibleWalletBalances(
          await ls.readWalletBalances(),
          d.allowTestMints,
        );
        const mints = L.rankSendMints({
          balances: bal.perMint,
          isPreferredMint: isSpellingOf(d.defaultMint),
          amount: amountSat,
        });
        if (!Arr.isReadonlyArrayNonEmpty(mints)) return tag("Insufficient");
        const { outcome: o } = await MR.attemptAtMints(
          mints,
          d.mintReachability,
          d.isOnline,
          (mint) =>
            ls.sendCashuToken({ amountSat, memo, mint, produceAs: "issued" }),
          (r) =>
            Result.isFailure(r) &&
            Predicate.isTagged(r.failure, "MintUnreachable"),
        );
        if (Result.isFailure(o))
          return {
            _tag: "Failed",
            detail: errOf(o.failure),
            insufficient: o.failure._tag === "InsufficientFunds",
          } as const;
        const r = o.success;
        logEv(
          PL.txEvent(
            S.transactionIdForOperation(r.operationId),
            r.amount,
            r.mint,
            "unknown",
            "swap",
            { details: { issuedToken: r.tokenText }, note: memo, unit: r.unit },
          ),
        );
        return { _tag: "Issued", receipt: r } as const;
      } catch (e) {
        return {
          _tag: "Failed",
          detail: errMsg(e),
          insufficient: false,
        } as const;
      }
    });
  const sendIssuedToken = async ({
    transfer: tr,
    contact,
    onClosed,
  }: Readonly<{
    transfer: L.TokenTransfer | null;
    contact: ContactIdentityRowLike;
    onClosed?: () => void;
  }>) => {
    const tokText = tr?.tokenText ?? "";
    if (!tr || !tokText) return tag("InvalidToken");
    const cid = (contact.id ?? "").trim();
    if (!cid) return tag("ContactNotFound");
    if (!d.currentNsec) return tag("MissingIdentity");
    const npub = normalizeNpubIdentifier(contact.npub ?? "");
    const pubHex =
      normalizePubkeyHex(contact.unknownPubkeyHex) ??
      (npub ? N.decodeNpub(npub) : null);
    if (!pubHex || !isPk(pubHex)) return tag("MissingContactNpub");
    const logSent = (phase: "complete" | "publish") =>
      logEv(
        PL.txEvent(
          S.transactionIdForOperation(tr.id),
          tr.amount,
          tr.mint,
          "cashu_chat",
          phase,
          {
            contactId: cid,
            details: { usedInputTokens: [tokText] },
            note: readCashuTokenMemo(tokText),
            unit: tr.unit,
          },
        ),
      );
    try {
      const id = N.identityFromNsec(d.currentNsec);
      if (!id) throw new Error("invalid nsec");
      const tok = decTok(tokText);
      if (Result.isFailure(tok)) throw new Error("invalid cashu token");
      const clientId = N.ClientId.make(makeLocalId());
      const pid = d.chat.appendLocalNostrMessage({
        contactId: cid,
        direction: "out",
        content: tokText,
        wrapId: `pending:${clientId}`,
        rumorId: null,
        pubkey: id.pubkey,
        createdAtSec: nowSeconds(),
        status: "pending",
        clientId,
      }).id;
      if (!pid) throw new Error("failed to persist message");
      const closed = await forget(tr.id);
      if (closed._tag !== "Done")
        return { _tag: "NotClosed", detail: closed.detail } as const;
      onClosed?.();
      const exit = await d.linkstr.enqueueOutbox({
        op: {
          _tag: "chat.token",
          draft: new N.TokenMessageDraft({
            to: pubHex,
            token: tok.success,
            clientId,
          }),
        },
        ref: N.OutboxRef.make(`message:${pid}`),
      });
      if (Exit.isFailure(exit))
        return { _tag: "Failed", detail: Cause.pretty(exit.cause) } as const;
      d.chat.updateLocalNostrMessage(pid, {
        createdAtSec: exit.value.sentAt,
        rumorId: exit.value.rumorId,
      });
      if (!d.isOnline()) return (logSent("publish"), tag("Queued"));
      const nid = N.ClientId.make(makeLocalId());
      let noticeOk = false;
      let noticeErr: string | null = null;
      let noticeWrap: string | null = null;
      try {
        const ne = await d.linkstr.sendPaymentNotice(
          new N.PaymentNoticeDraft({ to: pubHex, clientId: nid }),
        );
        if (Exit.isSuccess(ne)) {
          noticeOk = true;
          noticeWrap = ne.value.recipientCopy.wrapId;
        } else {
          const f = Cause.findErrorOption(ne.cause);
          noticeErr = Option.isSome(f) ? f.value._tag : null;
        }
      } catch (e) {
        noticeErr = getUnknownErrorMessage(e, "publish failed");
      }
      PL.logPayStep("payment-notice-publish", {
        anySuccess: noticeOk,
        clientId: nid,
        error: noticeErr,
        wrapId: noticeWrap,
      });
      logSent("complete");
      return tag("Sent");
    } catch (e) {
      return { _tag: "Failed", detail: String(e ?? "unknown") } as const;
    }
  };
  const recoverTokens = (
    {
      mode,
      mints,
      onProgress,
      recoverEnvelopes,
    }: Readonly<{
      mode: RecoverMode;
      mints: readonly L.MintUrl[];
      onProgress: (p: L.RestoreProgress) => void;
      recoverEnvelopes: () => Promise<void>;
    }>,
    opts?: StartedOpts,
  ) =>
    ops.runQueuedTask(async () => {
      opts?.onStarted?.();
      if (mints.length === 0) return tag("NothingToScan");
      try {
        if (mode !== "missing") {
          const res = await ls.reclaimCashuTokens(
            mode === "all" ? mints : undefined,
          );
          if (mode === "all") await recoverEnvelopes();
          return {
            _tag: "Reclaimed",
            report: res.reclaim,
            incomplete:
              res.reclaim.unresolvedProofs.length > 0 ||
              (res.restore?.unavailableMints.length ?? 0) > 0,
          } as const;
        }
        const { restore, reclaim } = await ls.restoreCashuTokens(
          mints,
          onProgress,
        );
        await recoverEnvelopes();
        if (reclaim.reclaimedAmount > 0)
          logEv(
            PL.txEvent(
              S.transactionIdForRestore(reclaim.reclaimedProofs),
              reclaim.reclaimedAmount,
              null,
              "cashu_restore",
              "restore",
              {
                direction: "in",
                details: { scannedMints: [...restore.scannedMints] },
              },
            ),
          );
        return {
          _tag: "Restored",
          restore,
          reclaim,
          incomplete:
            restore.unavailableMints.length > 0 ||
            reclaim.unresolvedProofs.length > 0,
        } as const;
      } catch (e) {
        return { _tag: "Failed", detail: String(e ?? "unknown") } as const;
      }
    });
  let issuedCheck: Promise<{
    readonly claimed: readonly { amount: number; id: string }[];
  }> | null = null;
  const statusMap = {
    live: tag("Live"),
    spent: tag("Spent"),
    unavailable: tag("Unavailable"),
  } as const;
  return {
    forget,
    issueToken,
    sendIssuedToken,
    recoverTokens,
    markExternalized: upd(lc.markExternalized),
    markIssued: upd(lc.markIssued),
    returnToWallet: upd(lc.returnToWallet),
    checkToken: (id: string, opts?: StartedOpts) =>
      runExcl(ops, async () => {
        opts?.onStarted?.();
        const o = await ls.checkCashuTransfer(id);
        return Result.isFailure(o)
          ? tag("Unknown")
          : statusMap[o.success.status];
      }),
    checkAllTokens: (opts?: StartedOpts) =>
      runExcl(
        ops,
        async () => (
          opts?.onStarted?.(),
          { _tag: "Checked", report: await ls.checkAllCashuTokens() } as const
        ),
      ),
    checkIssuedClaims: () =>
      (issuedCheck ??= lc
        .checkIssuedClaims()
        .then((r) => ({
          claimed: r.claimed.map((e) => ({
            amount: e.amount,
            id: e.operationId,
          })),
        }))
        .finally(() => (issuedCheck = null))),
    reclaimTransfer: (id: string) =>
      ops.runQueuedTask(async () => {
        try {
          return { _tag: "Reclaimed", report: await lc.reclaim(id) } as const;
        } catch (e) {
          return { _tag: "Failed", detail: errMsg(e) } as const;
        }
      }),
  };
};
export const tokensCommandsAtom = mapAsync3(
  chatWritesAtom,
  linkshuCommandsAtom,
  PL.paymentLogAtom,
  (chat, linkshu, paymentLog, get) =>
    makeTokensCommands({
      allowTestMints: get(allowTestMintsAtom),
      chat,
      currentNsec: get(currentNsecAtom),
      defaultMint: get(defaultMintAtom),
      isOnline: get(platformAtom).lifecycle.isOnline,
      linkshu,
      linkstr: linkstrCommands(get.registry),
      logPaymentEvent: paymentLog.logPaymentEvent,
      mintReachability: get(MR.mintReachabilityAtom),
      ops: get(walletOpsAtom),
    }),
);
