import { parseTokenText } from "@linky-fit/linkshu";
import { Result } from "effect";
import { useCallback, type Dispatch, type SetStateAction } from "react";
import * as CE from "../../lib/cashuStoredError";
import { isUnknownContactId } from "../../lib/contactIdentity";
import type { PaidOverlayContact } from "../../lib/paidOverlay";
import type { ReceiveCashuToken } from "../../state/linkshu/commands";
import type { RunQueuedTask } from "../../state/wallet/opQueue";
import { isHiddenTestMint } from "../../utils/mint";
import { useLatest } from "../useLatest";
import * as UI from "./paymentUi";

type Res = "terminal" | "transient";
const T = "terminal" as const;
const TR = "transient" as const;
export interface SaveCashuFromTextOptions {
  automatic?: boolean;
  contactId?: string;
  navigateToTokens?: boolean;
  navigateToWallet?: boolean;
  requestId?: string;
  onResolved?: (resolution: Res) => void;
}
export type SaveCashuDestination = "cashuTokens" | "wallet";
export interface UseSaveCashuFromTextParams extends UI.ReceiveUiParams {
  allowTestMints: boolean;
  findContact?: (contactId: string) => PaidOverlayContact | null;
  isCashuTokenStored: (tokenRaw: string) => boolean;
  navigate: (destination: SaveCashuDestination) => void;
  receiveCashuToken: ReceiveCashuToken | null;
  setCashuDraft: Dispatch<SetStateAction<string>>;
  runQueued: RunQueuedTask;
  setStatus: UI.SetStatus;
}
type Params = UseSaveCashuFromTextParams;
type Opt = SaveCashuFromTextOptions;
const save = async (p: Params, text: string, opt?: Opt) => {
  const { t } = p;
  const auto = opt?.automatic === true;
  const nav = () =>
    opt?.navigateToTokens
      ? p.navigate("cashuTokens")
      : opt?.navigateToWallet && p.navigate("wallet");
  const done = (msg: string, res?: Res, go = false) => {
    if (!auto) p.setStatus(msg);
    if (res) opt?.onResolved?.(res);
    if (go) nav();
  };
  const fail = (d: string, res: Res = TR) =>
    done(`${t("cashuAcceptFailed")}: ${d}`, res);
  const raw = text.trim();
  if (!raw) return done(t("pasteEmpty"));
  if (p.isCashuTokenStored(raw)) return done(t("cashuExists"), T, true);
  if (!p.receiveCashuToken)
    return done(`${t("errorPrefix")}: Cashu storage is not ready`, TR);
  if (isHiddenTestMint(parseTokenText(raw)?.mint ?? null, p.allowTestMints))
    return done(t("cashuTestMintRejected"), T);
  const cid = (opt?.contactId ?? "").trim();
  const unk = isUnknownContactId(cid) ? cid : null;
  const extra = {
    rawToken: raw,
    ...(unk && { unknownContactId: unk }),
    ...(opt?.requestId && { requestId: opt.requestId }),
  };
  const restore = () => !auto && p.setCashuDraft((d) => d || raw);
  if (!auto) p.setCashuDraft("");
  done(t("cashuAccepting"));
  const receive = p.receiveCashuToken;
  await p.runQueued(async () => {
    try {
      const res = await receive(raw, { automatic: auto });
      if (Result.isFailure(res)) {
        const e = res.failure;
        if (e._tag === "TokenAlreadyKnown")
          return done(t("cashuExists"), T, true);
        if (e._tag === "ReceiveDeferred")
          return done(t("cashuReceiveDeferred"), TR);
        const tr = CE.isTransientCashuErrorTag(e._tag);
        if (tr) restore();
        return fail(CE.describeTaggedCashuError(e) ?? e._tag, tr ? TR : T);
      }
      const r = res.success;
      opt?.onResolved?.(T);
      UI.recordReceive(p, r, { raw, cid: unk ? null : cid || null, extra });
      const fc = p.findContact;
      const contact = opt?.contactId && fc ? fc(opt.contactId) : null;
      UI.showPaid(p, r.amount, "paidReceived", { dir: "in", contact });
      nav();
    } catch (e) {
      restore();
      fail(UI.getUnknownErrorMessage(e, "Accept failed"));
    }
  });
};
export const useSaveCashuFromText = (params: Params) => {
  const ref = useLatest(params);
  return useCallback(
    (text: string, o?: Opt) => save(ref.current, text, o),
    [ref],
  );
};
