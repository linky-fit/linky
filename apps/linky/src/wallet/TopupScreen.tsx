import { useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import { useDefaultMintUrl } from "@linky-fit/linky-core/react/wallet/useDefaultMint";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useAmountInputKeypad } from "@linky-fit/linky-core/react/wallet/useAmountInputKeypad";
import { useOnchainTransfersShown } from "@linky-fit/linky-core/react/wallet/useOnchainTransfers";
import { useTopupInvoice } from "@linky-fit/linky-core/react/wallet/useTopupFlow";
import { currentNpubAtom } from "@linky-fit/linky-core/state/session/session";
import { scanCommandsAtom } from "@linky-fit/linky-core/state/shell/scan";
import { Button, Row, Stack, useTourTarget } from "@linky-fit/ui";
import { readClipboardText } from "../contacts/clipboard";
import { AppScreen } from "../navigation/AppScreen";
import { useNavigate } from "../navigation/navigate";
import { AmountKeypad } from "./AmountKeypad";
import { PaymentNoteInput } from "./PaymentNoteInput";
import { topupInvoiceRequestAtom } from "./topupInvoiceRequest";
import { ScanButton } from "../scan/ScanButton";

/** The amount and note of a topup, before its invoice is asked for. */
export function TopupScreen() {
  const showInvoiceTarget = useTourTarget("topup-show-invoice");
  const { t } = useTranslation();
  const { push } = useNavigate();
  const defaultMint = useDefaultMintUrl();
  const currentNpub = useAtomValue(currentNpubAtom);
  const scan = useAtomValue(scanCommandsAtom);
  const onchainShown = useOnchainTransfersShown();
  const setInvoiceRequest = useAtomSet(topupInvoiceRequestAtom);
  const {
    setTopupAmount,
    setTopupNote,
    topupAmount,
    topupInvoiceIsBusy,
    topupNote,
  } = useTopupInvoice();
  const amountSat = Number.parseInt(topupAmount.trim(), 10);
  const invalid =
    !currentNpub ||
    !Number.isFinite(amountSat) ||
    amountSat <= 0 ||
    topupInvoiceIsBusy;
  const input = useAmountInputKeypad({
    amount: topupAmount,
    onAmountChange: setTopupAmount,
    displayAmounts: useDisplayAmounts(),
    readClipboardText,
  });
  const pasteAmountOrScanValue = async () => {
    if (await input.pasteFromClipboard()) return;
    await scan?.read().pasteScanValue("receive");
  };
  return (
    <AppScreen
      route={{ kind: "topup" }}
      trailing={<ScanButton entryPoint="receive" />}
    >
      <Stack
        gap="$md"
        flexGrow={1}
        width="100%"
        maxWidth="$form"
        alignSelf="center"
        $wide={{ justifyContent: "center" }}
      >
        {defaultMint ? (
          <>
            <AmountKeypad
              amount={topupAmount}
              input={input}
              disabled={topupInvoiceIsBusy}
              below={
                <PaymentNoteInput
                  disabled={topupInvoiceIsBusy}
                  onChange={setTopupNote}
                  value={topupNote}
                />
              }
            />
            <Button
              disabled={invalid}
              ref={showInvoiceTarget}
              data-guide="topup-show-invoice"
              testID="topup-show-invoice"
              onPress={() => {
                if (invalid) return;
                setInvoiceRequest(amountSat);
                push({ kind: "topupInvoice" });
              }}
            >
              {t("topupShowInvoice")}
            </Button>
          </>
        ) : (
          <Button
            testID="topup-choose-mint"
            onPress={() => push({ kind: "mints" })}
          >
            {t("mintChooseDefault")}
          </Button>
        )}
        <Row flexWrap="wrap" justifyContent="center" gap="$xs">
          {defaultMint ? (
            <Button
              variant="ghost"
              size="sm"
              icon="CircleEllipsis"
              testID="topup-no-amount"
              onPress={() => push({ kind: "topupNoAmount" })}
            >
              {t("topupNoAmount")}
            </Button>
          ) : null}
          <Button
            variant="ghost"
            size="sm"
            icon="ClipboardPaste"
            disabled={scan === null}
            onPress={() => void pasteAmountOrScanValue()}
          >
            {t("paste")}
          </Button>
          {onchainShown ? (
            <Button
              variant="ghost"
              size="sm"
              icon="Bitcoin"
              testID="topup-onchain-receive"
              onPress={() => push({ kind: "onchainReceive" })}
            >
              {t("onchainReceiveTitle")}
            </Button>
          ) : null}
        </Row>
      </Stack>
    </AppScreen>
  );
}
