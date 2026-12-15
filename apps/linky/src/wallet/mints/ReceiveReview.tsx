import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { useDisplayContacts } from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { useNostrPictureByNpub } from "@linky-fit/linky-core/react/contacts/useProfileCache";
import { useDefaultMint } from "@linky-fit/linky-core/react/wallet/useDefaultMint";
import { useLoadedSetting } from "@linky-fit/linky-core/react/useLinksync";
import { useSetStatus } from "@linky-fit/linky-core/react/shell";
import { MintPicker } from "./MintNewScreen";
import { useMintDiscovery } from "@linky-fit/linky-core/react/wallet/useMintDiscovery";
import { MintSignals, MintRatings } from "./MintRatings";
import { RegistryContext, useAtomValue } from "@linky-fit/linkstr-react";
import type { AutoswapEstimate, ReceiveReceipt } from "@linky-fit/linkshu";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useMintTrust } from "@linky-fit/linky-core/react/wallet/useMintTrust";
import { useMoveMintFunds } from "@linky-fit/linky-core/react/wallet/useMoveMintFunds";
import { useWalletOps } from "@linky-fit/linky-core/react/wallet/useWalletOps";
import {
  mintTrustLoadedAtom,
  removeReviewed,
  tokenDetails,
  waitingTokensAtom,
  type ReviewToken,
} from "@linky-fit/linky-core/state/wallet/mintTrust";
import {
  Amount,
  Avatar,
  Button,
  Divider,
  ListRow,
  Notice,
  Row,
  Section,
  Sheet,
  Stack,
  Text,
} from "@linky-fit/ui";
import { useContext, useState } from "react";
import { useCopyText } from "../../contacts/clipboard";
import { useWalletCommands } from "../useWalletCommands";
import { useSingleFlight } from "../useSingleFlight";
import { MintIdentity, MintRow } from "./MintParts";

export function ReceiveReview({
  item,
  close,
}: {
  readonly item: ReviewToken;
  readonly close: () => void;
}) {
  const { t } = useTranslation();
  const registry = useContext(RegistryContext);
  const [declined, setDeclined] = useState(false);
  const { displayContactById } = useDisplayContacts();
  const sender = item.contactId ? displayContactById.get(item.contactId) : null;
  const pictures = useNostrPictureByNpub();
  const { setDefaultMint } = useDefaultMint();
  const savedDefault = useLoadedSetting("defaultMint");
  const setStatus = useSetStatus();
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
  const { ranked } = useMintDiscovery();
  const targets = trusted.filter((mint) => mint !== token?.mint);
  const [choice, choose] = useState<string | null>(null);
  const target = choice && targets.includes(choice) ? choice : targets[0];
  const trustRead = useAtomValue(mintTrustLoadedAtom);
  const makeDefault =
    trustRead && trusted.length === 0 && savedDefault === null
      ? async (mint: string) => {
          const saved = await setDefaultMint(mint, { onlyIfUnset: true });
          if (!saved.ok) setStatus(t("mintUpdateFailed"));
        }
      : undefined;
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
      if (!once) await makeDefault?.(token.mint);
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
  const options = declined || !!receipt;
  const move = options && token.unit === "sat" && targets.length > 0;
  return (
    <Sheet
      open
      hideTitle={!options}
      title={t(
        options
          ? move
            ? "mintMoveTitle"
            : token.unit === "sat"
              ? "mintAddTrusted"
              : "mintReview"
          : "mintReview",
      )}
      onOpenChange={(open) => {
        if (!open && !action.busy) close();
      }}
    >
      <Stack gap="$md">
        <Stack gap="$sm" alignItems="center">
          {!options && (
            <Text variant="label" color="$colorMuted">
              {t("mintReceiving")}
            </Text>
          )}
          <Amount
            size="md"
            value={String(receipt?.amount ?? token.amount)}
            unit={token.unit}
          />
          {sender?.name && !receipt ? (
            <Row gap="$sm" alignItems="center" maxWidth="100%">
              <Text color="$colorMuted">{t("mintFrom")}</Text>
              <Avatar
                size="sm"
                name={sender.name}
                fallback={sender.isUnknownContact ? "?" : undefined}
                uri={
                  sender.npub ? (pictures[sender.npub] ?? undefined) : undefined
                }
              />
              <Text variant="label" flexShrink={1} numberOfLines={2}>
                {sender.name}
              </Text>
            </Row>
          ) : null}
        </Stack>
        {!options && !known && (
          <>
            <Divider />
            <Text variant="title" role="heading">
              {t("mintTrustQuestion")}
            </Text>
          </>
        )}
        <MintIdentity mint={token.mint} />
        {item.unsaved && !receipt ? (
          <Notice tone="danger" title={t("mintTokenUnsaved")} />
        ) : null}
        {!options ? (
          <>
            {!known && (
              <>
                <MintRatings mint={token.mint} compact />
                <Text>{t("mintTrustInfo")}</Text>
                {makeDefault && (
                  <Text variant="label">{t("mintFirstDefault")}</Text>
                )}
              </>
            )}
            <Text variant="caption" color="$colorMuted">
              {t("mintWaitRisk")}
            </Text>
            <Button
              testID="mint-trust-receive"
              disabled={busy || !trustRead || savedDefault === undefined}
              onPress={() => void action.run("trust")}
            >
              {t(known ? "walletReceive" : "mintTrustReceive")}
            </Button>
            {!known && (
              <Button
                testID="mint-decline"
                variant="secondary"
                disabled={busy}
                onPress={() => {
                  reportAppLog({
                    tag: "receive.declineMint",
                    summary: "Show alternatives to trusting this mint",
                    payload: { targets: targets.length },
                  });
                  setDeclined(true);
                }}
              >
                {t("mintOtherOptions")}
              </Button>
            )}
          </>
        ) : null}
        {options && !receipt && !move && (
          <Text color="$colorMuted">
            {t(token.unit === "sat" ? "mintPickOther" : "mintOnlySat")}
          </Text>
        )}
        {options && !receipt && !move && token.unit === "sat" && (
          <MintPicker
            exclude={token.mint}
            onTrusted={choose}
            makeDefault={makeDefault}
          />
        )}
        {move ? (
          <>
            <Section title={t("mintMoveTarget")}>
              {targets.map((mint) => (
                <MintRow
                  key={mint}
                  mint={mint}
                  description={
                    receipt ? undefined : (
                      <MintSignals
                        row={ranked.find((row) => row.mint === mint)}
                      />
                    )
                  }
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
        {options && !receipt && (
          <Text variant="caption" color="$colorMuted">
            {t("mintWaitRisk")}
          </Text>
        )}
        {(options || known) && (
          <Button
            testID="mint-later"
            variant="ghost"
            disabled={action.busy}
            onPress={close}
          >
            {t(receipt ? (problem ? "close" : "mintKeepHere") : "mintLater")}
          </Button>
        )}
        {options && !receipt && (
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onPress={() => setDeclined(false)}
          >
            {t("back")}
          </Button>
        )}
        {!receipt && (options || item.unsaved || known) ? (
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
