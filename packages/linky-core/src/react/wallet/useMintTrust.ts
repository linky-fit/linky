import { RegistryContext, useAtomValue } from "@linky-fit/linkstr-react";
import { Effect } from "effect";
import React from "react";
import { reportAppLog } from "../../inspector/appLog";
import { runWrite } from "../../lib/storeWrite";
import { isMintDeleted, mintInfoRowsAtom } from "../../state/wallet/mintInfo";
import type { useSaveCashuFromText } from "./useSaveCashuFromText";
import { useWalletInventory } from "./useWalletInventory";
import {
  isInterruptedReceive,
  takenTokenProofs,
} from "../../lib/cashuTransfers";
import { tokenProofsKey } from "../../lib/tokenText";
import {
  issuerUrl,
  removeReviewed,
  reviewTokenAtom,
  tokenDetails,
  waitingTokensAtom,
  trustedMintsAtom,
} from "../../state/wallet/mintTrust";
import { defaultMintAtom } from "../../state/wallet/defaultMint";
import { allowTestMintsAtom } from "../../state/session/settings";
import { isHiddenTestMint, normalizeMintUrl } from "../../utils/mint";
import { useLoadedSetting, useSettingsRepository } from "../useLinksync";
import { useSetStatus, useTranslation } from "../shell";

export function useMintSharing() {
  const settings = useSettingsRepository();
  const share = useLoadedSetting("shareTrustedMints");
  const setSharing = async (enabled: boolean) => {
    const result = await runWrite(settings.set("shareTrustedMints", enabled));
    reportAppLog({
      tag: "settings.shareTrustedMints",
      summary: enabled ? "Share trusted mints" : "Stop sharing trusted mints",
      payload: { enabled, ok: result.ok },
    });
    return result;
  };
  return {
    sharing: share === undefined ? undefined : share === true,
    setSharing,
  };
}

export const useMintTrust = () => {
  const registry = React.useContext(RegistryContext);
  const trusted = useAtomValue(trustedMintsAtom);
  const settings = useSettingsRepository();
  const setStatus = useSetStatus();
  const { t } = useTranslation();
  const setTrusted = async (raw: string, enabled: boolean) => {
    const mint = issuerUrl(raw);
    if (
      !mint ||
      isHiddenTestMint(mint, registry.get(allowTestMintsAtom)) ||
      (!enabled && registry.get(defaultMintAtom) === mint)
    )
      return false;
    const without = (list: readonly string[] | null) =>
      (list ?? []).filter((url) => normalizeMintUrl(url) !== mint);
    const result = await runWrite(
      Effect.gen(function* () {
        if (!enabled) {
          const accepted = yield* settings.get("acceptedMints");
          if (accepted && without(accepted).length !== accepted.length)
            yield* settings.set("acceptedMints", without(accepted));
        }
        const others = new Set(without(yield* settings.get("trustedMints")));
        const current = registry.get(defaultMintAtom);
        if (current) others.add(current);
        if (enabled) others.add(mint);
        yield* settings.set("trustedMints", [...others]);
      }),
    );
    reportAppLog({
      tag: "settings.mintTrust",
      summary: enabled ? "Trust mint" : "Stop trusting mint",
      payload: { mint, enabled, ok: result.ok },
    });
    if (!result.ok) {
      setStatus(t("errorPrefix") + " " + result.error);
      return false;
    }
    if (enabled && isMintDeleted(registry.get(mintInfoRowsAtom), mint))
      registry.update(mintInfoRowsAtom, (rows) =>
        rows.filter((row) => normalizeMintUrl(row.url) !== mint),
      );
    return true;
  };
  return { trusted, setTrusted };
};

export function useWaitingTokens() {
  const waiting = useAtomValue(waitingTokensAtom);
  const allowTest = useAtomValue(allowTestMintsAtom);
  const trusted = useAtomValue(trustedMintsAtom);
  const { deferredReceives, transfers } = useWalletInventory();
  return React.useMemo(() => {
    const seen = new Set<string>();
    const pending = [...waiting];
    for (const op of deferredReceives) {
      if (op.tokenText && !trusted.includes(normalizeMintUrl(op.mint)))
        pending.push({ text: op.tokenText });
    }
    for (const transfer of transfers) {
      if (
        isInterruptedReceive(transfer) &&
        !trusted.includes(normalizeMintUrl(transfer.mint))
      )
        pending.push({ text: transfer.tokenText });
    }
    return pending.flatMap((item) => {
      const details = tokenDetails(item.text);
      if (!details || isHiddenTestMint(details.mint, allowTest)) return [];
      const key = tokenProofsKey(details.text) ?? details.text;
      if (seen.has(key)) return [];
      seen.add(key);
      return [{ ...item, ...details }];
    });
  }, [waiting, allowTest, trusted, deferredReceives, transfers]);
}

export function useSyncWaitingTokens(
  ready: boolean,
  save: ReturnType<typeof useSaveCashuFromText>,
) {
  const waiting = useAtomValue(waitingTokensAtom);
  const review = useAtomValue(reviewTokenAtom);
  const trusted = useAtomValue(trustedMintsAtom);
  const registry = React.useContext(RegistryContext);
  const { operations, transfers } = useWalletInventory();
  const attempted = React.useRef(new Set<string>());
  React.useEffect(() => {
    if (!waiting.length || !ready || review) return;
    const known = takenTokenProofs(transfers, operations);
    const settled = waiting.filter((item) =>
      known.has(tokenProofsKey(item.text) ?? ""),
    );
    if (settled.length) {
      removeReviewed(registry, settled);
      return;
    }
    for (const item of waiting) {
      if (attempted.current.has(item.text)) continue;
      const token = tokenDetails(item.text);
      if (!token || !trusted.includes(token.mint)) continue;
      attempted.current.add(item.text);
      void save(item.text, {
        automatic: true,
        ...(item.contactId ? { contactId: item.contactId } : {}),
        ...(item.requestId ? { requestId: item.requestId } : {}),
        onSpent: () => removeReviewed(registry, [item]),
      });
    }
  }, [operations, ready, registry, review, save, transfers, trusted, waiting]);
}
