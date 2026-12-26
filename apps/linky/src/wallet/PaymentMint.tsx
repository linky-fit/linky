import { useAtomValue } from "@linky-fit/linkstr-react";
import { trustedMintsAtom } from "@linky-fit/linky-core/state/wallet/mintTrust";
import { useRecurringMintUrl } from "@linky-fit/linky-core/react/wallet/useRecurringPaymentsActions";
import type { MintUrl } from "@linky-fit/linkshu";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  useWalletBalance,
  useWalletWhole,
} from "@linky-fit/linky-core/react/wallet/useWalletInventory";
import { formatMintLabel, toMintUrl } from "@linky-fit/linky-core/utils/mint";
import {
  Button,
  type ButtonProps,
  Icon,
  IconButton,
  ListRow,
  Row,
  Sheet,
  Stack,
  Text,
} from "@linky-fit/ui";
import { type ReactNode, useState } from "react";
import { useSingleFlight } from "./useSingleFlight";
import { MintIcon } from "./mints/MintParts";

interface SourceProps {
  readonly sourceMint: MintUrl | undefined;
  readonly onSelect: (mint: MintUrl | undefined) => void;
  readonly disabled?: boolean;
}

export function PaymentBalance({
  amount,
  onMax,
  disabled,
  picker,
}: {
  readonly amount: number;
  readonly onMax: (amount: string) => void;
  readonly disabled?: boolean;
  readonly picker?: ReactNode;
}) {
  const { t } = useTranslation();
  const { formatDisplayedAmountText } = useDisplayAmounts();
  const whole = useWalletWhole();
  return (
    <Row gap="$none" maxWidth="100%" flexWrap="wrap" justifyContent="center">
      {whole || amount > 0 ? (
        <Button
          variant="ghost"
          size="sm"
          disabled={amount <= 0 || disabled}
          onPress={() => onMax(String(amount))}
        >
          {`${t("availablePrefix")} ${formatDisplayedAmountText(amount)}`}
        </Button>
      ) : null}
      {picker}
      {!whole ? (
        <Text variant="caption" color="$colorMuted" textAlign="center">
          {t("walletStillRestoring")}
        </Text>
      ) : null}
    </Row>
  );
}

export function PaymentMintPicker({
  sourceMint,
  onSelect,
  disabled,
  placement = "dialog",
}: SourceProps & {
  readonly placement?: "dialog" | "balance" | "action" | "fee";
}) {
  const { t } = useTranslation();
  const { formatDisplayedAmountText } = useDisplayAmounts();
  const { mintBalances, cashuIsBusy } = useWalletBalance();
  const [open, setOpen] = useState(false);
  const funded = mintBalances.filter(({ amount }) => amount > 0);
  const label = t("sendFromMint");
  const unavailable = cashuIsBusy || !!disabled;
  const select = (mint?: MintUrl) => {
    setOpen(false);
    if (unavailable || sourceMint === mint) return;
    reportAppLog({
      tag: "pay.selectMint",
      summary: "Choose the mint for this payment",
      payload: { mint: mint ?? null },
    });
    onSelect(mint);
  };
  if (funded.length < 2) {
    if (!sourceMint || funded[0]?.mint === sourceMint) return null;
    return (
      <Button
        variant="ghost"
        size="sm"
        disabled={unavailable}
        onPress={() => select()}
      >
        {t("payMintAuto")}
      </Button>
    );
  }
  const choices = (
    <Stack gap="$none" alignSelf="stretch">
      <ListRow
        title={t("payMintAuto")}
        chevron={false}
        selected={!sourceMint}
        onPress={() => select()}
        disabled={unavailable}
      />
      {funded.map(({ mint, amount }) => (
        <ListRow
          key={mint}
          leading={<MintIcon mint={mint} size="sm" />}
          title={formatMintLabel(mint)}
          wrapTitle
          chevron={false}
          value={formatDisplayedAmountText(amount)}
          selected={mint === sourceMint}
          onPress={() => select(mint)}
          disabled={unavailable}
        />
      ))}
    </Stack>
  );
  const trigger = {
    testID: "pay-mint-picker",
    disabled: unavailable,
    onPress: () => setOpen(!open),
  };
  return (
    <>
      {placement !== "dialog" && !sourceMint ? (
        <IconButton
          {...trigger}
          accessibilityLabel={label}
          tooltip={label}
          size="sm"
          variant="ghost"
          icon="ChevronDown"
        />
      ) : (
        <Button
          {...trigger}
          aria-label={
            sourceMint ? label + " · " + formatMintLabel(sourceMint) : label
          }
          size="sm"
          variant="ghost"
          maxWidth="100%"
          flexShrink={1}
        >
          {sourceMint && <MintIcon mint={sourceMint} size="xs" />}
          {placement !== "action" && (
            <Text
              variant="caption"
              numberOfLines={1}
              flexShrink={1}
              color="$colorMuted"
            >
              {sourceMint ? formatMintLabel(sourceMint) : label}
            </Text>
          )}
          <Icon
            name={open ? "ChevronUp" : "ChevronDown"}
            size="sm"
            color="$colorMuted"
          />
        </Button>
      )}
      {open &&
        (placement !== "dialog" ? (
          <Sheet title={label} open onOpenChange={setOpen}>
            {choices}
          </Sheet>
        ) : (
          choices
        ))}
    </>
  );
}

/** Paired with the existing action so an automatic payment still takes one tap. */
export function MintPayButton({
  onPay,
  amountSat,
  ...button
}: Omit<ButtonProps, "onPress"> & {
  readonly amountSat: number | null;
  readonly onPay: (sourceMint?: MintUrl) => Promise<void> | void;
}) {
  const { t } = useTranslation();
  const [sourceMint, setSourceMint] = useState<MintUrl>();
  const { mintBalances } = useWalletBalance();
  const funds =
    mintBalances.find((entry) => entry.mint === sourceMint)?.amount ?? 0;
  const insufficient = sourceMint !== undefined && funds < (amountSat ?? 1);
  const payment = useSingleFlight(async () => {
    await onPay(sourceMint);
  });
  const busy = !!button.loading || payment.busy;
  return (
    <>
      <Button
        {...button}
        flex={1}
        loading={busy}
        disabled={busy || insufficient || !!button.disabled}
        tooltip={insufficient ? t("payInsufficient") : button.tooltip}
        onPress={() => void payment.run()}
      />
      <PaymentMintPicker
        placement="action"
        sourceMint={sourceMint}
        onSelect={setSourceMint}
        disabled={busy}
      />
    </>
  );
}

/** A schedule can be funded later. Its source is fixed when the schedule is saved. */
export function RecurringMintRow({
  sourceMint,
  onSelect,
  disabled,
  hideSingle,
}: SourceProps & { readonly hideSingle?: boolean }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const defaultMint = useRecurringMintUrl();
  const mints = useAtomValue(trustedMintsAtom).flatMap(
    (url) => toMintUrl(url) ?? [],
  );
  const chosen = sourceMint ?? defaultMint;
  const selectable = mints.length > 1;
  if (!selectable && sourceMint && !mints.includes(sourceMint)) {
    return (
      <Button
        variant="ghost"
        size="sm"
        disabled={disabled}
        onPress={() => onSelect(undefined)}
      >
        {t("payMintAuto")}
      </Button>
    );
  }
  if (hideSingle && !selectable) return null;
  return (
    <>
      <ListRow
        title={t("recurringMintLabel")}
        value={chosen ? formatMintLabel(chosen) : t("mintSelect")}
        disabled={disabled}
        onPress={selectable ? () => setOpen(true) : undefined}
      />
      {open && selectable && (
        <Sheet open title={t("sendFromMint")} onOpenChange={setOpen}>
          {mints.map((mint) => (
            <ListRow
              key={mint}
              leading={<MintIcon mint={mint} size="sm" />}
              title={formatMintLabel(mint)}
              wrapTitle
              selected={mint === chosen}
              chevron={false}
              value={mint === defaultMint ? t("defaultMintBadge") : undefined}
              onPress={() => {
                setOpen(false);
                reportAppLog({
                  tag: "pay.selectMint",
                  summary: "Choose the mint for a recurring payment",
                  payload: { mint },
                });
                onSelect(mint);
              }}
            />
          ))}
        </Sheet>
      )}
    </>
  );
}
