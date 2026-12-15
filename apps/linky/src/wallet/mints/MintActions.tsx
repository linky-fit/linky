import type { StoredProof } from "@linky-fit/linkshu";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { mintProofBundle } from "@linky-fit/linky-core/lib/mintHoldings";
import { usePushToast } from "@linky-fit/linky-core/react/shell";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useMintTrust } from "@linky-fit/linky-core/react/wallet/useMintTrust";
import { useDeleteMint } from "@linky-fit/linky-core/react/wallet/useMintInfo";
import { useWalletInventory } from "@linky-fit/linky-core/react/wallet/useWalletInventory";
import { useWalletOps } from "@linky-fit/linky-core/react/wallet/useWalletOps";
import { formatDisplayAmountText } from "@linky-fit/linky-core/utils/displayAmounts";
import { normalizeMintUrl } from "@linky-fit/linky-core/utils/mint";
import { Button, Dialog, Stack, Text } from "@linky-fit/ui";
import { Option } from "effect";
import { useState } from "react";
import { useNavigate } from "../../navigation/navigate";
import { isCancelledShareError, saveFile } from "../../platform/fileExport";
import { useLinkshuCommands } from "../useLinkshuCommands";
import { useSingleFlight } from "../useSingleFlight";

interface Confirmation {
  readonly kind: "export" | "remove";
  readonly proofs: readonly StoredProof[];
  readonly balance: number;
  readonly keepMint: boolean;
  readonly label: string;
}

export function MintActions({
  mint,
  isDefault,
  hasPending,
}: {
  readonly mint: string;
  readonly isDefault: boolean;
  readonly hasPending: boolean;
}) {
  const { lang, t } = useTranslation();
  const { proofs } = useWalletInventory();
  const available = proofs.filter(
    (proof) =>
      proof.state === "available" &&
      proof.unit === "sat" &&
      normalizeMintUrl(proof.mint) === mint,
  );
  const balance = available.reduce((sum, proof) => sum + proof.amount, 0);
  const keepMint = isDefault || hasPending;
  const { runExclusive, walletOpRunning } = useWalletOps();
  const commands = useLinkshuCommands();
  const deleteMint = useDeleteMint();
  const { trusted, setTrusted } = useMintTrust();
  const { replace } = useNavigate();
  const pushToast = usePushToast();
  const [action, setAction] = useState<Confirmation | null>(null);
  const exporting = action?.kind === "export";
  const removeLabel = keepMint
    ? t("mintClearBalance")
    : balance > 0
      ? t("mintDeleteFunded")
      : t("mintDelete");
  const ask = (kind: Confirmation["kind"]) =>
    setAction({
      kind,
      proofs: available,
      balance,
      keepMint,
      label: kind === "export" ? t("mintExportProofs") : removeLabel,
    });
  const confirm = useSingleFlight(async () => {
    if (!commands || !action) return;
    try {
      if (exporting) {
        await saveFile({
          bytes: mintProofBundle(mint, action.proofs),
          fileName: `linky-proofs-${new Date().toISOString().slice(0, 10)}.json`,
          title: action.label,
          type: "application/json",
        });
        reportAppLog({
          tag: "MintProofsExported",
          summary: "Exported mint proofs",
          payload: { mint, balance: action.balance },
        });
        return;
      }
      if (action.keepMint !== keepMint) {
        pushToast(t("mintRemoveFailed"));
        return;
      }
      const result = await runExclusive(() =>
        commands.discardMintBalance(
          mint,
          action.proofs.map(({ id }) => id),
        ),
      );
      if (Option.isNone(result) || !result.value) {
        pushToast(t("mintRemoveFailed"));
        return;
      }
      if (!keepMint) {
        if (trusted.includes(mint) && !(await setTrusted(mint, false))) return;
        deleteMint(mint);
      }
      replace({ kind: "mints" });
    } catch (error) {
      if (!exporting || !isCancelledShareError(error))
        pushToast(t(exporting ? "exportFailed" : "mintRemoveFailed"));
    } finally {
      setAction(null);
    }
  });
  const close = () => {
    if (!confirm.busy) setAction(null);
  };
  const disabled = !commands || walletOpRunning || confirm.busy;
  const description = exporting
    ? t("mintExportWarning")
    : action?.balance
      ? t("mintRemoveWarning")
      : t("mintDeleteWarning");
  return (
    <Stack gap="$sm">
      {balance > 0 ? (
        <Button
          variant="secondary"
          icon="Download"
          disabled={disabled}
          onPress={() => ask("export")}
        >
          {t("mintExportProofs")}
        </Button>
      ) : null}
      {!keepMint || balance > 0 ? (
        <Button
          variant="danger"
          icon="Trash2"
          disabled={disabled}
          onPress={() => ask("remove")}
        >
          {removeLabel}
        </Button>
      ) : null}
      {keepMint ? (
        <Text variant="caption" color="$colorMuted">
          {t(isDefault ? "mintRemoveDefaultHint" : "mintRemovePendingHint")}
        </Text>
      ) : null}
      {action !== null ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) close();
          }}
          title={action.label}
          description={description.replace("{mint}", mint).replace(
            "{amount}",
            formatDisplayAmountText(action.balance, {
              displayCurrency: "sat",
              fiatRates: null,
              lang,
            }),
          )}
          actions={
            <>
              <Button
                variant={exporting ? "primary" : "danger"}
                loading={confirm.busy}
                disabled={disabled}
                onPress={() => void confirm.run()}
              >
                {action.label}
              </Button>
              <Button
                variant="secondary"
                disabled={confirm.busy}
                onPress={close}
              >
                {t("cancel")}
              </Button>
            </>
          }
        />
      ) : null}
    </Stack>
  );
}
