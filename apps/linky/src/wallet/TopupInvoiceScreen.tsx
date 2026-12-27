import { useAtomValue } from "@linky-fit/linkstr-react";
import { useAnimatedQrFrame } from "@linky-fit/linky-core/react/useAnimatedQrFrame";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useTopupInvoice } from "@linky-fit/linky-core/react/wallet/useTopupFlow";
import { defaultMintAtom } from "@linky-fit/linky-core/state/wallet/defaultMint";
import { receiveMethodAtom } from "@linky-fit/linky-core/state/wallet/prefs";
import { optimizeCaseInsensitiveQrPayload } from "@linky-fit/linky-core/utils/qrPayload";
import {
  receiveQrModes,
  type ReceiveQrMode,
} from "@linky-fit/linky-core/utils/receiveMethod";
import {
  Button,
  type IconName,
  LoadingState,
  Notice,
  QRCode,
  Row,
  Spinner,
  Stack,
  Text,
  useTourTarget,
} from "@linky-fit/ui";
import { Redirect, useIsFocused } from "expo-router";
import { useState } from "react";

import { useNavigate } from "../navigation/navigate";
import { useCopyText } from "../contacts/clipboard";
import { AppScreen } from "../navigation/AppScreen";
import { routePath } from "../navigation/routes";
import { DisplayAmount } from "./DisplayAmount";
import { MintIcon } from "./mints/MintParts";
import { topupInvoiceRequestAtom } from "./topupInvoiceRequest";

/** What a mode's QR pays with; the universal one takes both, so it shows neither. */
const qrBadges: Partial<Record<ReceiveQrMode, IconName>> = {
  cashu: "Bean",
  "animated-cashu": "Bean",
  lightning: "Zap",
};

/** The payload each QR mode shows, without the modes this request cannot fill. */
const qrPayloads = ({
  cashuRequest,
  invoice,
  qrPayload,
}: {
  readonly cashuRequest: string | null;
  readonly invoice: string | null;
  readonly qrPayload: string | null;
}): Partial<Record<ReceiveQrMode, string>> => {
  const universal = (qrPayload ?? invoice ?? "").trim() || null;
  const cashu = (cashuRequest ?? "").trim() || null;
  const lightning = (invoice ?? "").trim() || null;
  return {
    // A request without a Lightning leg has nothing to add to its Cashu one.
    ...(universal !== null && universal !== cashu ? { universal } : {}),
    ...(cashu !== null ? { cashu, "animated-cashu": cashu } : {}),
    ...(lightning !== null ? { lightning } : {}),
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
  const [chosenMode, setChosenMode] = useState<ReceiveQrMode | null>(null);
  const payloads = qrPayloads({
    cashuRequest: topup.topupInvoiceCashuRequest,
    invoice: topup.topupInvoice,
    qrPayload: topup.topupInvoiceQrPayload,
  });
  const modes = receiveQrModes(receiveMethod).filter(
    (mode) => payloads[mode] !== undefined,
  );
  // Until the Lightning invoice arrives, the instant Cashu request stands in for the user's mode.
  const mode =
    chosenMode !== null && modes.includes(chosenMode)
      ? chosenMode
      : modes.includes(receiveMethod) || payloads.cashu === undefined
        ? modes[0]
        : "cashu";
  const payload = mode === undefined ? null : (payloads[mode] ?? null);
  const animatedFrame = useAnimatedQrFrame(
    mode === "animated-cashu" ? payload : null,
  );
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
  const qrValue =
    mode === "animated-cashu"
      ? (animatedFrame?.value ?? null)
      : mode === "lightning" && payload !== null
        ? optimizeCaseInsensitiveQrPayload(payload)
        : payload;
  // Paste fields rarely parse the universal BIP-321 URI, so it copies as the bare invoice.
  const copyValue =
    mode === "universal" ? (payloads.lightning ?? payload) : payload;
  const copy = () => {
    if (copyValue) void copyText(copyValue);
  };
  const nextMode =
    mode === undefined
      ? undefined
      : modes[(modes.indexOf(mode) + 1) % modes.length];
  const failure = topup.topupInvoiceError ? (
    <Notice
      tone="danger"
      title={topup.topupInvoiceError}
      action={{ label: t("onboardingRetry"), onPress: topup.retryInvoice }}
    />
  ) : null;
  return (
    <AppScreen route={{ kind: "topupInvoice" }} title={title}>
      <Stack gap="$lg">
        <Stack gap="$xs" alignItems="center">
          <DisplayAmount amount={requestedSat} accessibilityLabel={title} />
          {mintDisplay ? (
            <Row gap="$xs" alignItems="center" maxWidth="100%">
              <MintIcon mint={mint} size="xs" />
              <Text
                variant="caption"
                color="$colorMuted"
                numberOfLines={1}
                flexShrink={1}
              >
                {mintDisplay}
              </Text>
            </Row>
          ) : (
            <Text variant="caption" color="$colorMuted">
              {t("topupQrModeCashu")}
            </Text>
          )}
        </Stack>
        {payload !== null && mode !== undefined ? (
          <Stack gap="$md" alignItems="center">
            <Stack ref={qrTarget}>
              {qrValue === null ? (
                <Stack
                  alignItems="center"
                  justifyContent="center"
                  minHeight="$device"
                >
                  <Spinner size="lg" />
                </Stack>
              ) : (
                <QRCode
                  testID="topup-invoice-qr"
                  size="lg"
                  value={qrValue}
                  badge={qrBadges[mode]}
                  badgeProgress={
                    // A request that fits one frame does not animate.
                    animatedFrame !== null && animatedFrame.total > 1
                      ? {
                          value: animatedFrame.position,
                          max: animatedFrame.total,
                        }
                      : undefined
                  }
                  accessibilityLabel={t("copy")}
                  tooltip={t("copy")}
                  onPress={copy}
                />
              )}
            </Stack>
            {modes.length > 1 && nextMode !== undefined ? (
              <Button
                variant="ghost"
                size="sm"
                icon="Repeat"
                testID="topup-qr-mode"
                onPress={() => setChosenMode(nextMode)}
              >
                {t("topupQrOther")}
              </Button>
            ) : null}
            {failure}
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
        ) : topup.topupInvoiceIsBusy ? (
          <LoadingState label={t("topupFetchingInvoice")} />
        ) : failure !== null ? (
          failure
        ) : (
          <LoadingState
            label={t(defaultMintUrl ? "topupFetchingInvoice" : "loading")}
          />
        )}
      </Stack>
    </AppScreen>
  );
}
