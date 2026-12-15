import { contactPictureUrl } from "@linky-fit/linky-core/lib/derivedProfile";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { useDisplayContacts } from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { useNostrPictureByNpub } from "@linky-fit/linky-core/react/contacts/useProfileCache";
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
import { useState } from "react";

import { useTrustReceivedMint } from "./useTrustReceivedMint";
import { useSingleFlight } from "../useSingleFlight";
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

export function ReceiveReview({
  item,
  close,
}: {
  readonly item: ReviewToken;
  readonly close: () => void;
}) {
  const { t } = useTranslation();

  const picker = useMintPicker();
  const [selecting, setSelecting] = useState<"new" | "trusted" | null>(null);
  const { displayContactById } = useDisplayContacts();
  const sender = item.contactId ? displayContactById.get(item.contactId) : null;
  const [showStatus, setShowStatus] = useState(false);
  const senderName = sender?.name;
  const pictures = useNostrPictureByNpub();
  const photo =
    sender && senderName ? (
      <Avatar
        size="md"
        name={senderName}
        uri={contactPictureUrl(sender.npub, pictures) ?? undefined}
      />
    ) : null;
  const { trusted, trust, ready, makeDefault } = useTrustReceivedMint();
  const { setRule } = useMintSwapRules();
  const { rules, swap } = useReceiptSwap();
  const main = useDefaultMintUrl();
  const setDismissed = useSetPaymentDismissed();
  const toast = usePushToast();
  const [chosen, choose] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const known = trusted.includes(item.mint);
  const saved = rules?.find((rule) => rule.source === item.mint);
  const fallback = chosen ?? saved?.target;
  const target =
    main ??
    (fallback && trusted.includes(fallback)
      ? fallback
      : trusted.length === 1
        ? trusted[0]
        : null);
  const [pending, setPending] = useState<"trust" | "swap" | "dismiss">("trust");
  const swapReady =
    ready && !!rules && item.unit === "sat" && item.proofIds.length > 0;
  const action = useSingleFlight(
    async (choice: "trust" | "dismiss" | { swapTo: string }) => {
      setPending(typeof choice === "string" ? choice : "swap");
      setProblem(null);
      if (choice === "dismiss") {
        if (await setDismissed(item, true)) {
          close();
          toast(t("mintPaymentDismissed"));
        } else setProblem(t("mintUpdateFailed"));
        return;
      }
      if (choice === "trust") {
        if (await trust(item.mint)) close();
        return;
      }
      const destination = choice.swapTo;
      if (!swapReady || destination === item.mint) return;
      if (selecting === "new" && !(await trust(destination))) {
        setSelecting(null);
        setProblem(t("mintUpdateFailed"));
        return;
      }
      const savedRule = await setRule(
        item.mint,
        true,
        main || makeDefault ? undefined : destination,
      );
      const error = savedRule
        ? await swap(item, destination, false)
        : t("mintUpdateFailed");
      if (error) {
        choose(destination);
        setSelecting(null);
        setProblem(error);
      } else close();
    },
  );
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
                source: item.mint,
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
            {sender && senderName ? (
              <Row gap="$md" maxWidth="100%">
                {sender.isUnknownContact ? (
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
                  {t("mintSentYou").replace("{name}", () => senderName)}
                </Text>
              </Row>
            ) : (
              <Text variant="label" color="$colorMuted">
                {t(item.id ? "mintReceiving" : "mintBalance")}
              </Text>
            )}
            {sender?.isUnknownContact && showStatus && (
              <Text variant="caption" color="$colorMuted">
                {t("contactsSearchNotSaved")}
              </Text>
            )}
            <Amount size="md" value={String(item.amount)} unit={item.unit} />
          </Stack>
          <Divider />
          <MintInfoDisclosure mint={item.mint} />
          {problem && <Notice tone="danger" title={problem} />}
          <Button
            testID="mint-trust-receive"
            loading={action.busy && pending === "trust"}
            disabled={!ready || action.busy}
            onPress={() => (known ? close() : void action.run("trust"))}
          >
            {t(known ? "close" : "mintTrust")}
          </Button>
          {!known &&
            (item.unit !== "sat" ? (
              <Text variant="caption" color="$colorMuted">
                {t("mintOnlySat")}
              </Text>
            ) : target ? (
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
          {!known && item.swapFailed && item.proofIds.length > 0 && (
            <Button
              variant="ghost"
              icon="EyeOff"
              testID="mint-dismiss-payment"
              disabled={action.busy}
              loading={action.busy && pending === "dismiss"}
              onPress={() => void action.run("dismiss")}
            >
              {t("mintDismissPayment")}
            </Button>
          )}
        </Stack>
      )}
    </Sheet>
  );
}
