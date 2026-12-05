import type { StoredOperation, TokenText } from "@linky-fit/linkshu";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useWalletInventory } from "@linky-fit/linky-core/react/wallet/useWalletInventory";
import { normalizeMintUrl } from "@linky-fit/linky-core/utils/mint";
import { Button, Dialog, Divider, Row, Section, Stack } from "@linky-fit/ui";
import { useState } from "react";
import { useCopyText } from "../../contacts/clipboard";
import { useWalletTokens } from "../tokens/useWalletTokens";
import { useSingleFlight } from "../useSingleFlight";
import { MintPendingPill } from "./MintParts";

/** Tokens waiting for this mint, with a way to keep their text and give up on them. */
export function MintDeferredReceives({ mint }: { readonly mint: string }) {
  const { t } = useTranslation();
  const { formatDisplayedAmountText } = useDisplayAmounts();
  const { deferredReceives } = useWalletInventory();
  const { discardCashuDeferredReceive } = useWalletTokens();
  const copyText = useCopyText();
  const [discarding, setDiscarding] = useState<StoredOperation | null>(null);
  const discard = useSingleFlight(async () => {
    if (discarding === null) return;
    try {
      await discardCashuDeferredReceive(discarding.id);
    } finally {
      setDiscarding(null);
    }
  });

  const deferrals = deferredReceives.filter(
    (deferral) => normalizeMintUrl(deferral.mint) === mint,
  );
  if (deferrals.length === 0) return null;

  const copyButton = (tokenText: TokenText | null, inRow: boolean) =>
    tokenText === null ? null : (
      <Button
        variant="secondary"
        icon="Copy"
        flex={inRow ? 1 : undefined}
        disabled={discard.busy}
        onPress={() => void copyText(tokenText)}
      >
        {t("cashuDeferredCopyToken")}
      </Button>
    );
  const close = () => {
    if (!discard.busy) setDiscarding(null);
  };

  return (
    <>
      <Divider />
      <Section title={t("mintPendingTitle")}>
        {deferrals.map((deferral) => (
          <Stack key={deferral.id} testID="mint-deferred-receive" gap="$sm">
            <MintPendingPill amount={deferral.amount} />
            <Row gap="$sm">
              {copyButton(deferral.tokenText, true)}
              <Button
                variant="secondary"
                flex={1}
                onPress={() => setDiscarding(deferral)}
              >
                {t("cashuDeferredDiscard")}
              </Button>
            </Row>
          </Stack>
        ))}
      </Section>
      {discarding !== null ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) close();
          }}
          title={t("cashuDeferredDiscardTitle")}
          description={t("cashuDeferredDiscardBody").replace(
            "{amount}",
            formatDisplayedAmountText(discarding.amount),
          )}
          actions={
            <>
              {copyButton(discarding.tokenText, false)}
              <Button
                variant="danger"
                loading={discard.busy}
                onPress={() => void discard.run()}
              >
                {t("cashuDeferredDiscard")}
              </Button>
              <Button
                variant="secondary"
                disabled={discard.busy}
                onPress={close}
              >
                {t("cancel")}
              </Button>
            </>
          }
        />
      ) : null}
    </>
  );
}
