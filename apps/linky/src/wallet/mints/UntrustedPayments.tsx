import { useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import { contactPictureUrl } from "@linky-fit/linky-core/lib/derivedProfile";
import { useDisplayContacts } from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { useNostrPictureByNpub } from "@linky-fit/linky-core/react/contacts/useProfileCache";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useSetPaymentDismissed } from "@linky-fit/linky-core/react/wallet/useMintTrust";
import { usePushToast } from "@linky-fit/linky-core/react/shell";
import { ToggleRow } from "../../settings/ToggleRow";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  reviewTokenAtom,
  type ReviewToken,
} from "@linky-fit/linky-core/state/wallet/mintTrust";
import { untrustedReceiptsAtom } from "@linky-fit/linky-core/state/wallet/untrustedReceipts";
import { formatMintLabel } from "@linky-fit/linky-core/utils/mint";
import { UnitCyclePressable } from "../DisplayAmount";
import {
  Avatar,
  Button,
  IconButton,
  ListRow,
  Pill,
  Section,
  Text,
  Stack,
  Row,
  Pressable,
  Divider,
} from "@linky-fit/ui";
import { useState } from "react";
import { useNavigate } from "../../navigation/navigate";
import { useSingleFlight } from "../useSingleFlight";
import { useTrustReceivedMint } from "./useTrustReceivedMint";
import { MintIcon } from "./MintParts";

export function UntrustedPayments({
  preview = false,
}: {
  readonly preview?: boolean;
}) {
  const { t } = useTranslation();
  const { push } = useNavigate();
  const { trust, ready, makeDefault } = useTrustReceivedMint();
  const approve = useSingleFlight(async (mint: string) => {
    await trust(mint);
  });
  const [expanded, setExpanded] = useState(false);
  const { receipts, otherFunds } = useAtomValue(untrustedReceiptsAtom);
  const review = useAtomSet(reviewTokenAtom);
  const { displayContactById } = useDisplayContacts();
  const pictures = useNostrPictureByNpub();
  const { formatDisplayedAmountText } = useDisplayAmounts();
  const items = [...receipts, ...otherFunds];
  if (!items.length) return null;
  const rows = preview && !expanded ? items.slice(0, 3) : items;
  const totals = new Map<string, number>();
  for (const item of items)
    totals.set(item.unit, (totals.get(item.unit) ?? 0) + item.amount);
  const format = (amount: number, unit: string) =>
    unit === "sat" ? formatDisplayedAmountText(amount) : amount + " " + unit;
  return (
    <Stack gap="$xs">
      <Row
        paddingHorizontal="$md"
        paddingVertical="$sm"
        justifyContent="space-between"
        gap="$sm"
        flexWrap="wrap"
      >
        <Text eyebrow role="heading">
          {t("mintWaiting")}
        </Text>
        {items.length > 1 && (
          <UnitCyclePressable
            cycles={totals.has("sat")}
            testID="new-mints-total"
          >
            <Text variant="label">
              {Array.from(totals, ([unit, amount]) =>
                format(amount, unit),
              ).join(" · ")}
            </Text>
          </UnitCyclePressable>
        )}
      </Row>
      <Section grouped>
        {rows.map((item, index) => {
          const sender = item.contactId
            ? displayContactById.get(item.contactId)
            : null;
          const senderName = sender?.name;
          const issuer = formatMintLabel(item.mint);
          return (
            <Stack key={item.id ?? item.proofIds[0]} gap="$none">
              {index > 0 && <Divider />}
              <Row
                gap="$sm"
                paddingVertical="$sm"
                testID={preview ? "wallet-review-token" : "mint-review-token"}
              >
                <Pressable
                  testID="review-payment"
                  aria-label={[
                    senderName,
                    sender?.isUnknownContact && t("contactsSearchNotSaved"),
                    issuer,
                    format(item.amount, item.unit),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  onPress={() => review(item)}
                  flex={1}
                  minWidth={0}
                  alignItems="center"
                  gap="$sm"
                >
                  {sender && senderName ? (
                    <Avatar
                      size="md"
                      name={senderName}
                      uri={
                        contactPictureUrl(sender.npub, pictures) ?? undefined
                      }
                      fallback={sender.isUnknownContact ? "?" : undefined}
                    />
                  ) : (
                    <MintIcon mint={item.mint} size="md" />
                  )}
                  <Stack flex={1} minWidth={0} gap="$xxs">
                    <Row
                      gap="$xs"
                      flexWrap="wrap"
                      justifyContent="space-between"
                    >
                      {!!senderName && (
                        <Row gap="$xs" maxWidth="100%" flexShrink={1}>
                          <Text numberOfLines={1} flexShrink={1} minWidth={0}>
                            {senderName}
                          </Text>
                          {sender?.isUnknownContact && (
                            <Pill
                              label="?"
                              size="sm"
                              tone="warning"
                              accessibilityLabel={t("contactsSearchNotSaved")}
                            />
                          )}
                        </Row>
                      )}
                      <Text variant="label" flexShrink={1}>
                        {format(item.amount, item.unit)}
                      </Text>
                    </Row>
                    <Row gap="$xs">
                      {!!senderName && <MintIcon mint={item.mint} size="xs" />}
                      <Text
                        variant="caption"
                        color="$colorMuted"
                        flex={1}
                        minWidth={0}
                        numberOfLines={1}
                        ellipsizeMode="middle"
                      >
                        {issuer}
                      </Text>
                    </Row>
                  </Stack>
                </Pressable>
                <Row gap="$xs">
                  <Button
                    size="sm"
                    testID="mint-quick-trust"
                    disabled={!ready || approve.busy}
                    aria-label={t("mintTrust") + " · " + issuer}
                    tooltip={
                      makeDefault ? t("mintFirstDefault") : t("mintTrust")
                    }
                    onPress={() => void approve.run(item.mint)}
                  >
                    {t("mintQuickTrust")}
                  </Button>
                  <IconButton
                    icon={preview ? "Ellipsis" : "Settings"}
                    size="sm"
                    accessibilityLabel={
                      t(preview ? "mintOtherOptions" : "mintSettings") +
                      " · " +
                      issuer
                    }
                    tooltip={t(preview ? "mintOtherOptions" : "mintSettings")}
                    disabled={approve.busy}
                    onPress={() =>
                      preview
                        ? review(item)
                        : push({ kind: "mint", id: item.mint })
                    }
                  />
                </Row>
              </Row>
            </Stack>
          );
        })}
        {rows.length < items.length ? (
          <ListRow
            title={t("all") + " (" + items.length + ")"}
            chevron
            onPress={() => setExpanded(true)}
          />
        ) : null}
      </Section>
    </Stack>
  );
}

export function DismissedPayments() {
  const { dismissed } = useAtomValue(untrustedReceiptsAtom);
  const { t } = useTranslation();
  const [show, setShow] = useState(false);
  const setDismissed = useSetPaymentDismissed();
  const toast = usePushToast();
  const { formatDisplayedAmountText } = useDisplayAmounts();
  const { displayContactById } = useDisplayContacts();
  const restore = useSingleFlight(async (item: ReviewToken) => {
    if (!(await setDismissed(item, false))) toast(t("mintUpdateFailed"));
    else if (dismissed.length === 1) setShow(false);
  });
  if (!dismissed.length) return null;
  return (
    <Section grouped>
      <ToggleRow
        icon="EyeOff"
        title={t("mintShowDismissed")}
        testID="mint-show-dismissed"
        value={show}
        onValueChange={setShow}
      />
      {show &&
        dismissed.map((item) => {
          const sender = item.contactId
            ? displayContactById.get(item.contactId)
            : null;
          const amount =
            item.unit === "sat"
              ? formatDisplayedAmountText(item.amount)
              : item.amount + " " + item.unit;
          return (
            <ListRow
              key={item.id ?? item.proofIds[0]}
              testID="mint-dismissed-payment"
              leading={<MintIcon mint={item.mint} size="md" />}
              title={formatMintLabel(item.mint)}
              description={[amount, sender?.name].filter(Boolean).join(" · ")}
              trailing={
                <Button
                  size="sm"
                  variant="secondary"
                  testID="mint-restore-payment"
                  disabled={restore.busy}
                  onPress={() => void restore.run(item)}
                >
                  {t("restore")}
                </Button>
              }
            />
          );
        })}
    </Section>
  );
}
