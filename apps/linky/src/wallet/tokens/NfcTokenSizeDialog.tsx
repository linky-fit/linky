import type { SendReceipt, TokenTransfer } from "@linky-fit/linkshu";
import { useTranslation } from "@linky-fit/linky-core/react/shell";
import { useTokenReplacement } from "@linky-fit/linky-core/react/wallet/useWalletTokens";
import { Button, Dialog, LoadingState } from "@linky-fit/ui";
import { useEffect, useRef, useState } from "react";
import { useSingleFlight } from "../useSingleFlight";

// A URI record has a one-byte prefix code and a four-byte header (seven above 255 payload bytes).
const tokenLimit = (capacity: number) =>
  Math.max(Math.min(capacity - 4, 255), capacity - 7) - 1 - "cashu://".length;

export function NfcTokenSizeDialog({
  open,
  transfer,
  capacity,
  canReplace,
  busy,
  onClose,
  onIssued,
}: {
  readonly open: boolean;
  readonly transfer: TokenTransfer;
  readonly capacity: number;
  readonly canReplace: boolean;
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly onIssued: (receipt: SendReceipt) => Promise<void>;
}) {
  const { t, lang } = useTranslation();
  const { amounts, replaceToken } = useTokenReplacement(
    transfer,
    canReplace ? tokenLimit(capacity) : null,
  );
  const [picked, setPicked] = useState<number | null>(null);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const change = useSingleFlight(async (amount: number) => {
    setPicked(amount);
    const receipt = await replaceToken(amount);
    if (!active.current) return;
    if (receipt) await onIssued(receipt);
    else onClose();
  });
  const choices = canReplace || change.busy ? amounts : [];
  const label = (amount: number) => amount.toLocaleString(lang);
  return (
    <Dialog
      open={open}
      onOpenChange={(open) => {
        if (!open && !change.busy) onClose();
      }}
      title={t("nfcTokenSize").replace("{amount}", label(transfer.amount))}
      description={
        choices === null
          ? undefined
          : t(choices.length ? "nfcChooseAmount" : "nfcLargerTag")
      }
      actions={
        <>
          {choices?.map((amount) => (
            <Button
              key={amount}
              variant="secondary"
              disabled={busy || change.busy}
              loading={picked === amount}
              onPress={() => void change.run(amount)}
            >
              {t("nfcWriteAmount").replace("{amount}", label(amount))}
            </Button>
          ))}
          <Button variant="ghost" disabled={change.busy} onPress={onClose}>
            {t(choices?.length === 0 ? "close" : "payCancel")}
          </Button>
        </>
      }
    >
      {choices === null && <LoadingState label={t("loading")} />}
    </Dialog>
  );
}
