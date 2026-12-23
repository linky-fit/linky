import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { MintPicker } from "./MintNewScreen";
import { useMintPicker } from "./useMintPicker";
import { useMintDiscovery } from "@linky-fit/linky-core/react/wallet/useMintDiscovery";
import { MintSignals } from "./MintRatings";
import { MintInfoDisclosure } from "./MintInformation";
import {
  useMintSwapRules,
  useReceiptSwap,
  useSetPaymentDismissed,
} from "@linky-fit/linky-core/react/wallet/useMintTrust";
import { usePushToast } from "@linky-fit/linky-core/react/shell";
import { useDefaultMintUrl } from "@linky-fit/linky-core/react/wallet/useDefaultMint";
import { formatMintLabel } from "@linky-fit/linky-core/utils/mint";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { type ReviewToken } from "@linky-fit/linky-core/state/wallet/mintTrust";
import { amountsByUnit } from "@linky-fit/linky-core/state/wallet/untrustedReceipts";
import {
  Amount,
  Avatar,
  Button,
  Divider,
  Notice,
  Pill,
  Pressable,
  space,
  Row,
  IconButton,
  Sheet,
  Stack,
  Text,
} from "@linky-fit/ui";
import { useEffect, useState } from "react";

import { useTrustReceivedMint } from "./useTrustReceivedMint";
import { useHeldWhile } from "../useHeldWhile";
import { useSingleFlight } from "../useSingleFlight";
import { usePaymentSenders } from "./usePaymentSenders";
import { MintRow } from "./MintParts";

function TrustedChoices({
  mints,
  select,
}: {
  readonly mints: readonly string[];
  readonly select: (mint: string) => void;
}) {
  const { ranked } = useMintDiscovery();
  return mints.map((mint) => (
    <MintRow
      key={mint}
      mint={mint}
      selected={false}
      description={
        <MintSignals row={ranked.find((row) => row.mint === mint)} />
      }
      onPress={() => select(mint)}
    />
  ));
}

const formatAmounts = (payments: readonly ReviewToken[]) =>
  Array.from(
    amountsByUnit(payments),
    ([unit, amount]) => amount + " " + unit,
  ).join(" · ");

export function ReceiveReview({
  mint,
  payments,
  close,
}: {
  readonly mint: string;
  readonly payments: readonly ReviewToken[];
  readonly close: () => void;
}) {
  const { t } = useTranslation();

  const picker = useMintPicker();
  const [selecting, setSelecting] = useState<"new" | "trusted" | null>(null);
  const [showStatus, setShowStatus] = useState(false);
  const { trusted, trust, ready, makeDefault } = useTrustReceivedMint();
  const { setRule } = useMintSwapRules();
  const { rules, swap } = useReceiptSwap();
  const main = useDefaultMintUrl();
  const setDismissed = useSetPaymentDismissed();
  const toast = usePushToast();
  const [chosen, choose] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const known = trusted.includes(mint);
  const saved = rules?.find((rule) => rule.source === mint);
  const fallback = chosen ?? saved?.target;
  const target =
    main ??
    (fallback && trusted.includes(fallback)
      ? fallback
      : trusted.length === 1
        ? trusted[0]
        : null);
  const swappable = payments.filter(({ unit }) => unit === "sat");
  const failed = payments.filter(({ swapFailed }) => swapFailed);
  const [pending, setPending] = useState<"trust" | "swap" | "dismiss">("trust");
  const swapReady =
    ready &&
    !!rules &&
    swappable.length > 0 &&
    swappable.every(({ proofIds }) => proofIds.length > 0);
  const action = useSingleFlight(
    async (choice: "trust" | "dismiss" | { swapTo: string }) => {
      setPending(typeof choice === "string" ? choice : "swap");
      setProblem(null);
      if (choice === "dismiss") {
        for (const payment of failed)
          if (!(await setDismissed(payment, true))) {
            setProblem(t("mintUpdateFailed"));
            return;
          }
        close();
        toast(t("mintPaymentDismissed"));
        return;
      }
      if (choice === "trust") {
        if (await trust(mint)) close();
        return;
      }
      const destination = choice.swapTo;
      if (!swapReady || destination === mint) return;
      if (selecting === "new" && !(await trust(destination))) {
        setSelecting(null);
        setProblem(t("mintUpdateFailed"));
        return;
      }
      const savedRule = await setRule(
        mint,
        true,
        main || makeDefault ? undefined : destination,
      );
      let error = savedRule ? null : t("mintUpdateFailed");
      // Swapped one by one, so each payment keeps its own swap in History and its sender if it fails.
      if (savedRule)
        for (const payment of swappable)
          error = (await swap(payment, destination, false)) ?? error;
      if (error) {
        choose(destination);
        setSelecting(null);
        setProblem(error);
      } else close();
    },
  );
  const settled = payments.length === 0;
  // A swap takes its payments off the waiting list before it reports how it ended.
  const held = action.busy || (settled && problem !== null);
  const shown = useHeldWhile(payments, held);
  useEffect(() => {
    if (settled && !held) close();
  }, [settled, held, close]);
  const senders = usePaymentSenders()(shown);
  const sender = senders.length === 1 ? senders[0] : undefined;
  const photo = sender && <Avatar name={sender.name} uri={sender.uri} />;
  const selected = (mint: string) => {
    choose(mint);
    setSelecting(null);
  };
  return (
    <Sheet
      open
      hideTitle
      title={t(
        selecting ? "mintSelect" : known ? "mintReview" : "mintTrustQuestion",
      )}
      onOpenChange={(open) => {
        if (!open && !action.busy) close();
      }}
    >
      {selecting ? (
        <Stack gap="$md">
          <Row gap="$xs">
            <IconButton
              icon="ChevronLeft"
              size="sm"
              variant="ghost"
              testID="mint-select-back"
              disabled={action.busy}
              accessibilityLabel={t("back")}
              onPress={picker.backToList ?? (() => setSelecting(null))}
            />
            <Text variant="title" role="heading">
              {t("mintSelect")}
            </Text>
          </Row>
          {selecting === "trusted" ? (
            <TrustedChoices mints={trusted} select={selected} />
          ) : (
            <MintPicker
              picker={picker}
              payment={{
                source: mint,
                firstDefault: !!makeDefault,
                ready: swapReady && !action.busy,
                confirm: (swapTo) => action.run({ swapTo }),
              }}
            />
          )}
        </Stack>
      ) : (
        <Stack gap="$md">
          <Stack gap="$sm" alignItems="center">
            {sender ? (
              <Row gap="$md" maxWidth="100%">
                {sender.notSaved ? (
                  <Pressable
                    position="relative"
                    flexShrink={0}
                    aria-label={t("contactsSearchNotSaved")}
                    aria-expanded={showStatus}
                    tooltip={t("contactsSearchNotSaved")}
                    onPress={() => setShowStatus(!showStatus)}
                  >
                    {photo}
                    <Stack
                      position="absolute"
                      bottom={-space.xxs}
                      right={-space.xs}
                      borderRadius="$pill"
                      backgroundColor="$surfaceRaised"
                    >
                      <Pill label="?" size="sm" tone="warning" />
                    </Stack>
                  </Pressable>
                ) : (
                  photo
                )}
                <Text
                  variant="body"
                  flexShrink={1}
                  numberOfLines={2}
                  $platform-web={{ wordBreak: "break-word" }}
                >
                  {t("mintSentYou").replace("{name}", () => sender.name)}
                </Text>
              </Row>
            ) : (
              <Text variant="label" color="$colorMuted">
                {t(
                  shown.some(({ id }) => id) ? "mintReceiving" : "mintBalance",
                )}
              </Text>
            )}
            {sender?.notSaved && showStatus && (
              <Text variant="caption" color="$colorMuted">
                {t("contactsSearchNotSaved")}
              </Text>
            )}
            {Array.from(amountsByUnit(shown), ([unit, amount]) => (
              <Amount key={unit} size="md" value={String(amount)} unit={unit} />
            ))}
            {senders.length > 1 &&
              senders.map((sender) => (
                <Row
                  key={sender.id}
                  testID="mint-review-sender"
                  gap="$sm"
                  width="100%"
                >
                  <Avatar size="sm" name={sender.name} uri={sender.uri} />
                  <Text flexShrink={1} minWidth={0} numberOfLines={1}>
                    {sender.name}
                  </Text>
                  {sender.notSaved && (
                    <Pill
                      label="?"
                      size="sm"
                      tone="warning"
                      accessibilityLabel={t("contactsSearchNotSaved")}
                    />
                  )}
                  <Text variant="label" flex={1} textAlign="right">
                    {formatAmounts(sender.payments)}
                  </Text>
                </Row>
              ))}
          </Stack>
          <Divider />
          <MintInfoDisclosure mint={mint} />
          {problem && <Notice tone="danger" title={problem} />}
          <Button
            testID="mint-trust-receive"
            loading={action.busy && pending === "trust"}
            disabled={!ready || action.busy}
            onPress={() => (known ? close() : void action.run("trust"))}
          >
            {t(known ? "close" : "mintTrust")}
          </Button>
          {!known && shown.some(({ unit }) => unit !== "sat") && (
            <Text variant="caption" color="$colorMuted">
              {t("mintOnlySat")}
            </Text>
          )}
          {!known &&
            shown.some(({ unit }) => unit === "sat") &&
            (target ? (
              <Button
                testID="mint-swap"
                variant="secondary"
                loading={action.busy && pending === "swap"}
                disabled={!swapReady || action.busy}
                onPress={() => void action.run({ swapTo: target })}
              >
                {main
                  ? t("mintAlwaysSwap")
                  : t("mintSwapTo").replace("{mint}", () =>
                      formatMintLabel(target),
                    )}
              </Button>
            ) : (
              <Button
                testID="mint-select"
                variant="secondary"
                disabled={!ready || action.busy}
                onPress={() => {
                  reportAppLog({
                    tag: "receive.selectMint",
                    summary: "Choose a destination mint",
                    payload: { targets: trusted.length },
                  });
                  setSelecting(trusted.length ? "trusted" : "new");
                }}
              >
                {t("mintSelect")}
              </Button>
            ))}
          {!known && failed.length > 0 && (
            <Button
              variant="ghost"
              icon="EyeOff"
              testID="mint-dismiss-payment"
              disabled={action.busy}
              loading={action.busy && pending === "dismiss"}
              onPress={() => void action.run("dismiss")}
            >
              {[
                t("mintDismissPayment"),
                failed.length < payments.length && formatAmounts(failed),
              ]
                .filter(Boolean)
                .join(" · ")}
            </Button>
          )}
        </Stack>
      )}
    </Sheet>
  );
}
