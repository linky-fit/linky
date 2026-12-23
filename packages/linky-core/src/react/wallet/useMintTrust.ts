import { RegistryContext, useAtomValue } from "@linky-fit/linkstr-react";
import { Effect, Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import { moveFundsCommandsAtom } from "../../state/wallet/moveFunds";
import React from "react";
import { reportAppLog } from "../../inspector/appLog";
import { runWrite } from "../../lib/storeWrite";
import { isMintDeleted, mintInfoRowsAtom } from "../../state/wallet/mintInfo";
import type { useSaveCashuFromText } from "./useSaveCashuFromText";
import { useWalletInventory } from "./useWalletInventory";
import { takenTokenProofs } from "../../lib/cashuTransfers";
import { tokenProofsKey } from "../../lib/tokenText";
import {
  issuerUrl,
  mintSwapRulesAtom,
  type ReviewToken,
  removeReviewed,
  tokenDetails,
  waitingTokensAtom,
  trustedMintsAtom,
} from "../../state/wallet/mintTrust";
import { defaultMintAtom } from "../../state/wallet/defaultMint";
import { allowTestMintsAtom } from "../../state/session/settings";
import { isHiddenTestMint, normalizeMintUrl } from "../../utils/mint";
import {
  useLoadedSetting,
  useSettingsRepository,
  useWalletRepository,
} from "../useLinksync";
import { useSetStatus, useTranslation } from "../shell";

export function useSetPaymentDismissed() {
  const { proofs } = useWalletRepository();
  return async (item: ReviewToken, dismissed: boolean) => {
    if (!item.proofIds.length || (dismissed && !item.swapFailed)) return false;
    const result = await runWrite(
      Effect.asVoid(
        proofs.write({
          update: item.proofIds.map((id) => ({
            id,
            patch: { reviewDismissed: dismissed },
          })),
        }),
      ),
    );
    reportAppLog({
      tag: "receive.dismissal",
      summary: dismissed
        ? "Dismiss payment reminder"
        : "Restore payment reminder",
      links: {
        ...(item.id ? { operation: item.id } : {}),
        proof: [...item.proofIds],
      },
      payload: { mint: item.mint, dismissed, ok: result.ok },
    });
    return result.ok;
  };
}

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
    sharing: share === null ? true : share,
    setSharing,
  };
}

export function useMintSwapRules() {
  const rules = useAtomValue(mintSwapRulesAtom);
  const settings = useSettingsRepository();
  const setStatus = useSetStatus();
  const { t } = useTranslation();
  const setRule = async (source: string, enabled: boolean, target?: string) => {
    const result = await runWrite(
      Effect.gen(function* () {
        const current = yield* settings.get("mintSwapRules");
        const others = (current ?? []).filter((rule) => rule.source !== source);
        yield* settings.set(
          "mintSwapRules",
          enabled
            ? [...others, target ? { source, target } : { source }]
            : others,
        );
      }),
    );
    reportAppLog({
      tag: "settings.mintSwapRules",
      summary: enabled
        ? "Always swap new payments from this mint"
        : "Stop swapping new payments from this mint",
      payload: { source, target, enabled, ok: result.ok },
    });
    if (!result.ok) setStatus(t("mintUpdateFailed"));
    return result.ok;
  };
  return { rules, setRule };
}

export function useReceiptSwap() {
  const { proofs } = useWalletRepository();
  const registry = React.useContext(RegistryContext);
  const settings = useSettingsRepository();
  const setStatus = useSetStatus();
  const { t } = useTranslation();
  const rules = useAtomValue(mintSwapRulesAtom);
  const swap = React.useCallback(
    async (receipt: ReviewToken, target: string, automatic: boolean) => {
      const commands = Option.getOrNull(
        AsyncResult.value(registry.get(moveFundsCommandsAtom)),
      );
      if (!commands) return t("walletNotReady");
      const result = await commands
        .swapReceipt(receipt, target, async () => {
          const current = await Effect.runPromise(
            settings.get("mintSwapRules"),
          );
          const rule = current?.find((r) => r.source === receipt.mint);
          return (
            !!rule && (registry.get(defaultMintAtom) ?? rule.target) === target
          );
        })
        .catch(() => ({ _tag: "Errored" }) as const);
      const failed = result._tag === "Insufficient" || result._tag === "Failed";
      const recorded =
        failed &&
        (await runWrite(
          Effect.gen(function* () {
            // A rejected melt may have replaced the original proofs with new ones.
            const available = yield* proofs.loadUnspent;
            const update = available
              .filter(
                (proof) =>
                  proof.state === "available" &&
                  normalizeMintUrl(proof.mint) === receipt.mint &&
                  proof.unit === receipt.unit &&
                  (receipt.proofIds.includes(proof.id) ||
                    (receipt.id !== null &&
                      proof.sourceOperationId === receipt.id)),
              )
              .map(({ id }) => ({ id, patch: { reviewSwapFailed: true } }));
            if (update.length) yield* proofs.write({ update });
          }),
        ));
      reportAppLog({
        tag: "receive.swap",
        summary: "Swap received payment to a trusted mint",
        payload: {
          source: receipt.mint,
          target,
          automatic,
          result: result._tag,
          ...(recorded && { failureSaved: recorded.ok }),
        },
      });
      switch (result._tag) {
        case "Moved":
          return null;
        case "ClaimPending":
          setStatus(t("mintMovePending"));
          return null;
        case "Insufficient":
          return t("mintTooSmall");
        case "Failed":
        case "Errored":
          return t("mintSwapFailed");
        default:
          return t("mintMoveNotAllowed");
      }
    },
    [proofs, registry, settings, setStatus, t],
  );
  return { rules, swap };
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
        const rules = yield* settings.get("mintSwapRules");
        if (
          rules?.some(
            (rule) =>
              rule.source === mint || (!enabled && rule.target === mint),
          )
        ) {
          yield* settings.set(
            "mintSwapRules",
            rules.filter(
              (rule) =>
                rule.source !== mint && (enabled || rule.target !== mint),
            ),
          );
        }
        if (!enabled) {
          const accepted = yield* settings.get("acceptedMints");
          if (accepted && without(accepted).length !== accepted.length)
            yield* settings.set("acceptedMints", without(accepted));
        }
        const saved = yield* settings.get("trustedMints");
        const remaining = without(saved);
        if (!enabled && remaining.length === (saved?.length ?? 0)) return;
        const others = new Set(remaining);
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

export function useSyncWaitingTokens(
  ready: boolean,
  save: ReturnType<typeof useSaveCashuFromText>,
) {
  const waiting = useAtomValue(waitingTokensAtom);

  const registry = React.useContext(RegistryContext);
  const { operations, transfers } = useWalletInventory();
  const attempted = React.useRef(new Set<string>());
  React.useEffect(() => {
    if (!waiting.length || !ready) return;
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
      if (!token) continue;
      attempted.current.add(item.text);
      void save(item.text, {
        automatic: true,
        ...(item.contactId ? { contactId: item.contactId } : {}),
        ...(item.requestId ? { requestId: item.requestId } : {}),
        onSpent: () => removeReviewed(registry, [item]),
      });
    }
  }, [operations, ready, registry, save, transfers, waiting]);
}
