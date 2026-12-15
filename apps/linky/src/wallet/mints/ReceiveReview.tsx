import { MintRatings } from "./MintRatings";
import { RegistryContext } from "@linky-fit/linkstr-react";
import type { AutoswapEstimate, ReceiveReceipt } from "@linky-fit/linkshu";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useMintTrust } from "@linky-fit/linky-core/react/wallet/useMintTrust";
import { useMoveMintFunds } from "@linky-fit/linky-core/react/wallet/useMoveMintFunds";
import { useWalletOps } from "@linky-fit/linky-core/react/wallet/useWalletOps";
import {
  removeReviewed,
  tokenDetails,
  waitingTokensAtom,
  type ReviewToken,
} from "@linky-fit/linky-core/state/wallet/mintTrust";
import {
  Button,
  ListRow,
  Notice,
  Section,
  Sheet,
  Stack,
  Text,
} from "@linky-fit/ui";
import { useContext, useState } from "react";
import { useCopyText } from "../../contacts/clipboard";
import { useWalletCommands } from "../useWalletCommands";
import { useSingleFlight } from "../useSingleFlight";
import { MintRow } from "./MintParts";

export function ReceiveReview({
  item,
  close,
}: {
  readonly item: ReviewToken;
  readonly close: () => void;
}) {
  const { t } = useTranslation();
  const registry = useContext(RegistryContext);
  const wallet = useWalletCommands();
  const { trusted, setTrusted } = useMintTrust();
  const { walletOpRunning } = useWalletOps();
  const { priceMintMove, moveConfirmedMintFunds } = useMoveMintFunds({
    exactEstimates: true,
  });
  const copyText = useCopyText();
  const token = tokenDetails(item.text);
  const [receipt, setReceipt] = useState<ReceiveReceipt | null>(null);
  const [estimate, setEstimate] = useState<AutoswapEstimate | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const targets = trusted.filter((mint) => mint !== token?.mint);
  const [choice, choose] = useState<string | null>(null);
  const target = choice ?? targets[0];
  const priced =
    estimate &&
    targets.includes(estimate.targetMint) &&
    estimate.targetMint === target
      ? estimate
      : null;
  const price = async (received: ReceiveReceipt, targetMint: string) => {
    setProblem(null);
    const result = await priceMintMove({
      sourceMint: received.mint,
      sourceProofIds: received.proofIds ?? [],
      targetMint,
    });
    if (
      result._tag === "Estimated" &&
      result.estimate.totalFromSource <= received.amount
    )
      setEstimate(result.estimate);
    else
      setProblem(
        t(
          result._tag === "Insufficient"
            ? "mintTooSmall"
            : "mintMoveEstimateFailed",
        ),
      );
  };
  const action = useSingleFlight(
    async (mode: "trust" | "once" | "price" | "move") => {
      if (!token || !wallet) return;
      if (receipt) {
        if (mode === "price" && target) await price(receipt, target);
        if (mode !== "move" || !priced) return;
        const result = await moveConfirmedMintFunds({
          sourceMint: receipt.mint,
          sourceProofIds: receipt.proofIds ?? [],
          targetMint: priced.targetMint,
          amountSat: priced.amount,
          sourceBalance: receipt.amount,
          maxFromSource: priced.totalFromSource,
        });
        setEstimate(null);
        if (result._tag === "Moved") close();
        else
          setProblem(
            t(
              result._tag === "Changed"
                ? "mintMoveChanged"
                : "mintCheckBalance",
            ),
          );
        return;
      }
      const once = mode === "once";
      if (
        !once &&
        !trusted.includes(token.mint) &&
        !(await setTrusted(token.mint, true))
      )
        return;
      let prepared: ReceiveReceipt | null = null;
      await wallet().saveCashuFromText(token.text, {
        ...(item.contactId ? { contactId: item.contactId } : {}),
        ...(item.requestId ? { requestId: item.requestId } : {}),
        navigateToTokens: item.navigateToTokens === true,
        navigateToWallet: item.navigateToWallet === true,
        approvedMint: token.mint,
        ...(once
          ? {
              prepareMove: (value: ReceiveReceipt) => {
                prepared = value;
                setReceipt(value);
              },
            }
          : {}),
        onSpent: () => {
          removeReviewed(
            registry,
            registry
              .get(waitingTokensAtom)
              .filter((entry) => entry.text === token.text),
          );
        },
      });
      if (prepared && target) await price(prepared, target);
      else close();
    },
  );
  const busy = action.busy || walletOpRunning || !wallet;
  if (!token) return null;
  const known = trusted.includes(token.mint);
  const move = token.unit === "sat" && targets.length > 0;
  return (
    <Sheet
      open
      title={receipt ? t("mintMoveTitle") : t("mintReview")}
      onOpenChange={(open) => {
        if (!open && !action.busy) close();
      }}
    >
      <Stack gap="$md">
        <Stack gap="$xs">
          <Text variant="title">
            {receipt?.amount ?? token.amount} {token.unit}
          </Text>
          <Text variant="label">{token.mint}</Text>
        </Stack>
        {!receipt ? (
          <>
            {item.unsaved ? (
              <Notice tone="danger" title={t("mintTokenUnsaved")} />
            ) : null}
            {!known ? <MintRatings mint={token.mint} compact /> : null}
            {!known ? <Text>{t("mintTrustInfo")}</Text> : null}
            <Text color="$colorMuted">{t("mintWaitRisk")}</Text>
            <Button
              testID="mint-trust-receive"
              disabled={busy}
              onPress={() => void action.run("trust")}
            >
              {t(known ? "walletReceive" : "mintTrustReceive")}
            </Button>
          </>
        ) : null}
        {move ? (
          <>
            <Section title={t("mintMoveTarget")}>
              {targets.map((mint) => (
                <MintRow
                  key={mint}
                  mint={mint}
                  selected={mint === target}
                  disabled={busy}
                  chevron={false}
                  onPress={() => {
                    choose(mint);
                    setEstimate(null);
                    setProblem(null);
                  }}
                />
              ))}
            </Section>
            {!receipt ? (
              <>
                <Text variant="caption" color="$colorMuted">
                  {t("mintOnceInfo")}
                </Text>
                <Button
                  testID="mint-receive-once"
                  variant="secondary"
                  disabled={busy}
                  onPress={() => void action.run("once")}
                >
                  {t("mintReceiveOnce")}
                </Button>
              </>
            ) : null}
          </>
        ) : null}
        {receipt ? (
          <>
            <Text color="$colorMuted">{t("mintReceivedHere")}</Text>
            {problem ? <Notice tone="danger" title={problem} /> : null}
            {priced ? (
              <>
                <ListRow
                  title={t("mintMoveArrives")}
                  value={priced.amount + " sat"}
                />
                <ListRow
                  title={t("mintMoveFeeLightning")}
                  value={priced.lightningFeeReserve + " sat"}
                />
                <ListRow
                  title={t("mintMoveFeeInput")}
                  value={priced.inputFee + " sat"}
                />
                <ListRow
                  title={t("mintMoveTotal")}
                  value={priced.totalFromSource + " sat"}
                />
                <Text variant="caption" color="$colorMuted">
                  {t("mintMoveEstimateNote")}
                </Text>
                <Button
                  testID="mint-once-confirm"
                  disabled={busy}
                  onPress={() => void action.run("move")}
                >
                  {t("mintMoveConfirm")}
                </Button>
              </>
            ) : target ? (
              <Button
                disabled={busy}
                loading={action.busy}
                onPress={() => void action.run("price")}
              >
                {t("mintMoveEstimate")}
              </Button>
            ) : null}
          </>
        ) : null}
        <Button
          testID="mint-later"
          variant="ghost"
          disabled={action.busy}
          onPress={close}
        >
          {t(receipt ? "close" : "mintLater")}
        </Button>
        {!receipt ? (
          <Button
            variant="ghost"
            size="sm"
            onPress={() => void copyText(token.text)}
          >
            {t("cashuDeferredCopyToken")}
          </Button>
        ) : null}
      </Stack>
    </Sheet>
  );
}
