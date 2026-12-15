import type { MintUrl } from "@linky-fit/linkshu";
import { PaymentBalance } from "./PaymentMint";
import {
  getLnurlPayDisplayText,
  inferLightningAddressFromLnurlTarget,
} from "@linky-fit/linkshu";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  getLnurlPayAmountRangeError,
  useLnurlPayPreview,
} from "@linky-fit/linky-core/react/wallet/useLnurlPayPreview";
import {
  useKnownLnAddressPayContact,
  useLnAddressPayDraft,
} from "@linky-fit/linky-core/react/wallet/usePaymentDrafts";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { lnAddressPayTargetAtom } from "@linky-fit/linky-core/state/wallet/contactPay";
import { formatMiddleDots } from "@linky-fit/linky-core/utils/formatting";
import { Avatar, LoadingState, Stack, Text } from "@linky-fit/ui";
import { Redirect } from "expo-router";
import { useEffect, useState } from "react";
import { AppScreen } from "../navigation/AppScreen";
import { routePath, upOf } from "../navigation/routes";
import { LightningFeeHint } from "./LightningFeeHint";
import { LnurlPayPreviewNotices } from "./LnurlPayPreviewNotices";
import { PaymentAmountPanel } from "./PaymentAmountPanel";
import { useLoadedBalance } from "./useBalance";
import { useWalletCommands } from "./useWalletCommands";

const ROUTE = { kind: "lnAddressPay" } as const;

/** Pays a lightning address or LNURL-pay target within its amount limits, with its note when it takes one. */
export function LnAddressPayScreen() {
  const target = useAtomValue(lnAddressPayTargetAtom);
  if (target === null)
    return <Redirect href={routePath(upOf(ROUTE) ?? { kind: "wallet" })} />;
  return (
    <AppScreen route={ROUTE}>
      <AddressAmount key={target} lnAddress={target} />
    </AppScreen>
  );
}

function AddressAmount({ lnAddress }: { readonly lnAddress: string }) {
  const { t } = useTranslation();
  const { config } = useAtomValue(platformAtom);
  const commands = useWalletCommands();
  const {
    knownLnAddressPayContact: knownContact,
    knownLnAddressPayContactPictureUrl,
  } = useKnownLnAddressPayContact("lnAddressPay");
  const draft = useLnAddressPayDraft();
  const [sourceMint, setSourceMint] = useState<MintUrl | undefined>(
    draft.sourceMint,
  );
  const balance = useLoadedBalance(sourceMint);
  const { setLnAddressPayAmount } = draft;
  const {
    error: previewError,
    fixedAmountSat,
    loading: previewLoading,
    preview,
  } = useLnurlPayPreview(lnAddress, config.lnurlProxyOrigin);

  useEffect(() => {
    if (fixedAmountSat === null) return;
    const next = String(fixedAmountSat);
    setLnAddressPayAmount((current) => (current === next ? current : next));
  }, [fixedAmountSat, setLnAddressPayAmount]);

  if (balance === null) return <LoadingState label={t("loading")} />;
  const amountSat = Number.parseInt(draft.lnAddressPayAmount.trim(), 10);
  const displayAddress = formatMiddleDots(
    knownContact?.lnAddress ??
      preview?.lightningAddress ??
      inferLightningAddressFromLnurlTarget(lnAddress) ??
      formatMiddleDots(getLnurlPayDisplayText(lnAddress), 36),
    36,
  );
  const rangeError = getLnurlPayAmountRangeError(preview, amountSat, t);
  // LUD-12: only a recipient that accepts comments gets a note.
  const commentAllowed = preview?.commentAllowed ?? 0;
  // The recipient's limit first: topping up would not lift it.
  const submitBlockedReason =
    rangeError ??
    (amountSat > balance.cashuBalanceAfterMelt
      ? t("payInsufficient")
      : undefined);
  const invalid =
    !balance.canPayWithCashu ||
    !Number.isFinite(amountSat) ||
    amountSat <= 0 ||
    amountSat > balance.cashuBalanceAfterMelt ||
    previewLoading ||
    previewError !== null ||
    rangeError !== null;
  return (
    <PaymentAmountPanel
      amount={draft.lnAddressPayAmount}
      amountHint={
        amountSat > 0 ? (
          <LightningFeeHint sourceMint={sourceMint} amountSat={amountSat} />
        ) : null
      }
      busy={balance.cashuIsBusy || previewLoading}
      header={
        <Stack alignItems="center" gap="$xs">
          <Avatar
            name={knownContact?.name || displayAddress}
            uri={knownLnAddressPayContactPictureUrl ?? undefined}
            size="md"
          />
          {knownContact?.name ? (
            <Text variant="title" numberOfLines={1}>
              {knownContact.name}
            </Text>
          ) : null}
          <Text
            color="$colorMuted"
            textAlign="center"
            numberOfLines={1}
            testID="ln-address-pay-target"
          >
            {displayAddress}
          </Text>
          <PaymentBalance
            sourceMint={sourceMint}
            onSelect={setSourceMint}
            amount={balance.cashuBalance}
            onMax={setLnAddressPayAmount}
            disabled={balance.cashuIsBusy}
          />
        </Stack>
      }
      note={
        commentAllowed > 0
          ? {
              maxLength: commentAllowed,
              onChange: draft.setLnAddressPayNote,
              value: draft.lnAddressPayNote,
            }
          : undefined
      }
      notices={
        <LnurlPayPreviewNotices
          error={previewError}
          loading={previewLoading}
          preview={preview}
        />
      }
      onAmountChange={setLnAddressPayAmount}
      onSubmit={async () => {
        if (invalid || commands === null) return;
        await commands().payLightningAddressWithCashu(
          lnAddress,
          amountSat,
          commentAllowed > 0 ? draft.lnAddressPayNote.trim() || null : null,
          preview,
          sourceMint,
        );
      }}
      submitDisabled={invalid || commands === null}
      submitBlockedReason={submitBlockedReason}
    />
  );
}
