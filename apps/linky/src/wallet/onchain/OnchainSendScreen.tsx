import type { MintUrl } from "@linky-fit/linkshu";
import { PaymentMintPicker } from "../PaymentMint";
import { useAtomValue } from "@linky-fit/linkstr-react";
import {
  newOnchainTransferProblem,
  type NewOnchainTransferDraft,
} from "@linky-fit/linky-core/lib/onchainTransfers";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  useWalletBalance,
  useWalletInventory,
} from "@linky-fit/linky-core/react/wallet/useWalletInventory";
import {
  onchainSendPrefillAtom,
  type OnchainSendPrefill,
} from "@linky-fit/linky-core/state/wallet/onchainTransfers";
import {
  amountWithServiceFee,
  serviceFeeBasisPoints,
  type OnchainConfig,
} from "@linky-fit/onchain-transfer";
import {
  Button,
  IconButton,
  ListRow,
  LoadingState,
  Notice,
  Row,
  Stack,
  Switch,
  Text,
  TextField,
} from "@linky-fit/ui";
import { useCallback, useRef, useState } from "react";
import { Keyboard } from "react-native";
import { AppScreen } from "../../navigation/AppScreen";
import { DisplayAmount } from "../DisplayAmount";
import { useHeldWhile } from "../useHeldWhile";
import { useSingleFlight } from "../useSingleFlight";
import { OnchainConfigGate } from "./OnchainParts";
import { useOnchainCommands } from "./useOnchainCommands";

interface OnchainSendFormProps {
  readonly config: OnchainConfig;
  /** The most an on-chain send can pay, moving funds between mints included. */
  readonly payableSat: number;
  readonly prefill: OnchainSendPrefill | null;
  /** Resolves once the request was handled; false keeps the form for another try. */
  readonly onSubmit: (
    draft: NewOnchainTransferDraft,
    sourceMint?: MintUrl,
  ) => Promise<boolean>;
}

/** The payout address and one amount: the largest the balance pays with the fee on top, stepped down or up among the operator's amounts. */
export function OnchainSendForm({
  config,
  payableSat,
  prefill,
  onSubmit,
}: OnchainSendFormProps) {
  const { t } = useTranslation();
  const { formatDisplayedAmountText: amountText } = useDisplayAmounts();
  const feeBasisPoints = serviceFeeBasisPoints(config, "send");
  const total = (amount: number) =>
    amountWithServiceFee(amount, feeBasisPoints);
  const amounts = [...config.amounts].sort((a, b) => a - b);
  const affordable = amounts.filter((amount) => total(amount) <= payableSat);
  const scannedAmount = prefill?.amount ?? null;
  const [amount, setAmount] = useState<number | null>(() =>
    scannedAmount !== null && affordable.includes(scannedAmount)
      ? scannedAmount
      : (affordable.at(-1) ?? null),
  );
  const [sourceMint, setSourceMint] = useState<MintUrl>();
  const { mintBalances } = useWalletBalance();
  const available = sourceMint
    ? (mintBalances.find((entry) => entry.mint === sourceMint)?.amount ?? 0)
    : payableSat;
  const insufficient = amount !== null && total(amount) > available;
  const [payoutAddress, setPayoutAddress] = useState(
    prefill?.payoutAddress ?? "",
  );
  // The recipient asked for an amount the send cannot be made for; the user confirms they agreed on another.
  const unavailableAmount =
    scannedAmount !== null && scannedAmount !== amount ? scannedAmount : null;
  const [differentAmountChecked, setDifferentAmountChecked] = useState(false);
  // The screen stays pressable while the stack animates it away, so a requested send stays requested.
  const requested = useRef(false);
  const [done, setDone] = useState(false);
  const draft: NewOnchainTransferDraft = {
    direction: "send",
    amount,
    payoutAddress,
  };
  const problem = newOnchainTransferProblem(draft, config);
  const blocked =
    insufficient ||
    problem !== null ||
    (unavailableAmount !== null && !differentAmountChecked);
  const index = amount === null ? -1 : affordable.indexOf(amount);
  const step = (delta: -1 | 1) => {
    const next = affordable[index + delta];
    if (next !== undefined) setAmount(next);
  };
  const submit = useSingleFlight(async () => {
    if (blocked || requested.current) return;
    Keyboard.dismiss();
    if (!(await onSubmit(draft, sourceMint))) return;
    requested.current = true;
    setDone(true);
  });

  return (
    <Stack gap="$lg">
      <Text color="$colorSubtle">{t("onchainSendArrivalNotice")}</Text>
      {unavailableAmount === null ? null : (
        <>
          <Notice
            tone="warning"
            title={t("onchainSendAmountUnavailable").replace(
              "{amount}",
              amountText(unavailableAmount),
            )}
            description={t("onchainSendAmountUnavailableHint")}
          />
          <ListRow
            title={t("onchainSendDifferentAmountChecked")}
            trailing={
              <Switch
                accessibilityLabel={t("onchainSendDifferentAmountChecked")}
                value={differentAmountChecked}
                onValueChange={setDifferentAmountChecked}
              />
            }
          />
        </>
      )}
      {amount === null ? (
        <Notice
          tone="warning"
          title={t("onchainSendMinimum").replace(
            "{min}",
            amountText(total(amounts[0] ?? 0)),
          )}
        />
      ) : (
        <Stack alignItems="center" gap="$xs" paddingVertical="$lg">
          <Row alignItems="center" gap="$lg">
            <IconButton
              icon="Minus"
              variant="secondary"
              accessibilityLabel={t("onchainSendLowerAmount")}
              disabled={index <= 0}
              onPress={() => step(-1)}
              testID="onchain-transfer-amount-down"
            />
            <DisplayAmount
              amount={amount}
              size="lg"
              testID="onchain-transfer-amount"
            />
            <IconButton
              icon="Plus"
              variant="secondary"
              accessibilityLabel={t("onchainSendHigherAmount")}
              disabled={index >= affordable.length - 1}
              onPress={() => step(1)}
              testID="onchain-transfer-amount-up"
            />
          </Row>
          <Row gap="$xs" flexWrap="wrap" justifyContent="center">
            <Text
              variant="caption"
              color="$colorMuted"
              testID="onchain-transfer-fee"
            >
              {t("onchainSendFeeCaption").replace(
                "{fee}",
                amountText(total(amount) - amount),
              )}
            </Text>
            <PaymentMintPicker
              placement="fee"
              sourceMint={sourceMint}
              onSelect={setSourceMint}
              disabled={submit.busy || done}
            />
          </Row>
          {insufficient && (
            <Text variant="caption" color="$danger">
              {t("payInsufficient")}
            </Text>
          )}
        </Stack>
      )}
      <TextField
        label={t("onchainSendPayoutAddress")}
        value={payoutAddress}
        onChangeText={setPayoutAddress}
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        error={
          problem === "payoutAddressInvalid"
            ? t("onchainTransferAddressInvalid")
            : undefined
        }
        onSubmitEditing={() => void submit.run()}
        testID="onchain-transfer-payoutAddress"
      />
      <Button
        disabled={blocked || done}
        loading={submit.busy || done}
        onPress={() => void submit.run()}
        testID="onchain-transfer-continue"
      >
        {t("onchainSendSubmit")}
      </Button>
    </Stack>
  );
}

type SendRequestState = "idle" | "running" | "requested";

/** The screen's send request, which outlives a form a link starts over: none while one runs, and none once one went out. */
const useSendRequest = (
  request: (
    draft: NewOnchainTransferDraft,
    config: OnchainConfig,
    sourceMint?: MintUrl,
  ) => Promise<boolean>,
) => {
  const state = useRef<SendRequestState>("idle");
  const [shown, setShown] = useState<SendRequestState>("idle");
  const submit = useCallback(
    async (
      draft: NewOnchainTransferDraft,
      config: OnchainConfig,
      sourceMint?: MintUrl,
    ): Promise<boolean> => {
      if (state.current !== "idle") return false;
      const move = (next: SendRequestState) => {
        state.current = next;
        setShown(next);
      };
      move("running");
      let requested = false;
      try {
        requested = await request(draft, config, sourceMint);
        return requested;
      } finally {
        move(requested ? "requested" : "idle");
      }
    },
    [request],
  );
  return { idle: shown === "idle", submit };
};

/** An on-chain send: the form under the operator's config, paid right away once requested. */
export function OnchainSendScreen() {
  const { t } = useTranslation();
  const { loaded } = useWalletInventory();
  const { cashuBalanceAfterMelt } = useWalletBalance();
  const { requestOnchainTransfer } = useOnchainCommands();
  const request = useSendRequest(requestOnchainTransfer);
  const prefill = useHeldWhile(
    useAtomValue(onchainSendPrefillAtom),
    !request.idle,
  );
  return (
    <AppScreen route={{ kind: "onchainSend" }}>
      <OnchainConfigGate>
        {(onchainConfig) =>
          // The amounts offered follow the balance, so the form waits for it.
          loaded ? (
            <OnchainSendForm
              // A link opened while the form shows another one starts it over, once no request runs.
              key={
                prefill === null
                  ? ""
                  : `${prefill.payoutAddress} ${prefill.amount}`
              }
              config={onchainConfig}
              payableSat={cashuBalanceAfterMelt}
              prefill={prefill}
              onSubmit={(draft, sourceMint) =>
                request.submit(draft, onchainConfig, sourceMint)
              }
            />
          ) : (
            <LoadingState label={t("loading")} />
          )
        }
      </OnchainConfigGate>
    </AppScreen>
  );
}
