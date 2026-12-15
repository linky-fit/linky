import { useAtom, useAtomValue } from "@linky-fit/linkstr-react";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useTopupInvoice } from "@linky-fit/linky-core/react/wallet/useTopupFlow";
import { reviewTokenAtom } from "@linky-fit/linky-core/state/wallet/mintTrust";
import { waitingTopupTokenAtom } from "@linky-fit/linky-core/state/wallet/topup";
import { defaultMintAtom } from "@linky-fit/linky-core/state/wallet/defaultMint";
import { receiveMethodAtom } from "@linky-fit/linky-core/state/wallet/prefs";
import { optimizeCaseInsensitiveQrPayload } from "@linky-fit/linky-core/utils/qrPayload";
import type { ReceiveMethod } from "@linky-fit/linky-core/utils/receiveMethod";
import {
  Button,
  LoadingState,
  Notice,
  QRCode,
  Stack,
  useTourTarget,
} from "@linky-fit/ui";
import { Redirect, useIsFocused } from "expo-router";
import { useEffect, useRef } from "react";
import { useNavigate } from "../navigation/navigate";
import { useCopyText } from "../contacts/clipboard";
import { AppScreen } from "../navigation/AppScreen";
import { routePath } from "../navigation/routes";
import { DisplayAmount } from "./DisplayAmount";
import { topupInvoiceRequestAtom } from "./topupInvoiceRequest";

/** What the QR shows and what copying takes for the user's receive method. */
const invoicePayloads = ({
  cashuRequest,
  invoice,
  qrPayload,
  receiveMethod,
}: {
  readonly cashuRequest: string | null;
  readonly invoice: string | null;
  readonly qrPayload: string | null;
  readonly receiveMethod: ReceiveMethod;
}) => {
  const universal = (qrPayload ?? invoice ?? "").trim() || null;
  const cashu = (cashuRequest ?? "").trim() || null;
  const lightning = (invoice ?? "").trim() || null;
  const preferred =
    receiveMethod === "cashu"
      ? cashu
      : receiveMethod === "lightning"
        ? lightning
        : universal;
  const selected = preferred ?? universal;
  return {
    qrValue:
      selected !== null && selected === lightning
        ? optimizeCaseInsensitiveQrPayload(selected)
        : selected,
    // Paste fields rarely parse the universal BIP-321 URI, so it copies as the bare invoice.
    copyValue: selected === universal ? (lightning ?? universal) : selected,
  };
};

/**
 * The topup's invoice and QR, asked for when the screen opens and minted in
 * the background once paid, even after the user leaves; opened without a
 * request, as after a restart, it returns to the amount entry.
 */
export function TopupInvoiceScreen() {
  const qrTarget = useTourTarget("topup-invoice-qr");
  const { t } = useTranslation();
  const copyText = useCopyText();
  const receiveMethod = useAtomValue(receiveMethodAtom);
  const defaultMintUrl = useAtomValue(defaultMintAtom);
  const topup = useTopupInvoice();
  const requestedSat = useAtomValue(topupInvoiceRequestAtom);
  const { push } = useNavigate();
  const focused = useIsFocused();
  const [review, setReview] = useAtom(reviewTokenAtom);
  const waiting = useAtomValue(waitingTopupTokenAtom);
  const prompted = useRef<string | null>(null);
  useEffect(() => {
    if (!focused || review || !waiting || prompted.current === waiting.text)
      return;
    prompted.current = waiting.text;
    setReview(waiting);
  }, [focused, review, waiting, setReview]);
  const title = t(
    defaultMintUrl && !topup.cashuOnly
      ? "topupInvoiceTitle"
      : "requestPaymentLabel",
  );
  if (requestedSat === null)
    return focused ? <Redirect href={routePath({ kind: "topup" })} /> : null;
  const mint = topup.cashuOnly
    ? ""
    : (topup.topupMintUrl ?? defaultMintUrl ?? "");
  const mintDisplay = mint
    .trim()
    .replace(/^https?:\/\//, "")
    .replace(/\/+$/, "");
  const { qrValue, copyValue } = invoicePayloads({
    cashuRequest: topup.topupInvoiceCashuRequest,
    invoice: topup.topupInvoice,
    qrPayload: topup.topupInvoiceQrPayload,
    receiveMethod,
  });
  const copy = () => {
    if (copyValue) void copyText(copyValue);
  };
  return (
    <AppScreen route={{ kind: "topupInvoice" }} title={title}>
      <Stack gap="$lg">
        <DisplayAmount
          amount={requestedSat}
          accessibilityLabel={title}
          caption={
            mintDisplay
              ? `${t("transactionDetailMint")}: ${mintDisplay}`
              : t("topupQrModeCashu")
          }
        />
        {waiting ? (
          <Button
            testID="topup-review-token"
            onPress={() => setReview(waiting)}
          >
            {t("mintReview")}
          </Button>
        ) : topup.topupInvoiceIsBusy ? (
          <LoadingState label={t("topupFetchingInvoice")} />
        ) : qrValue ? (
          <Stack gap="$lg">
            <Stack ref={qrTarget}>
              <QRCode
                testID="topup-invoice-qr"
                value={qrValue}
                accessibilityLabel={t("copy")}
                onPress={copy}
              />
            </Stack>
            <Button
              variant="secondary"
              icon="Copy"
              testID="topup-invoice-copy"
              onPress={copy}
            >
              {t("copy")}
            </Button>
            {!defaultMintUrl && (
              <Button
                variant="ghost"
                size="sm"
                testID="topup-choose-mint"
                onPress={() => push({ kind: "mints" })}
              >
                {t("topupEnableLightning")}
              </Button>
            )}
          </Stack>
        ) : topup.topupInvoiceError ? (
          <Notice tone="danger" title={topup.topupInvoiceError} />
        ) : (
          <LoadingState
            label={t(defaultMintUrl ? "topupFetchingInvoice" : "loading")}
          />
        )}
      </Stack>
    </AppScreen>
  );
}
