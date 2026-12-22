import { SafetyButton, ReportWarning } from "../contacts/Moderation";
import { isFeatureEnabled } from "@linky-fit/linky-core/platform/features";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { contactPictureUrl } from "@linky-fit/linky-core/lib/derivedProfile";
import { loadCachedProfile } from "@linky-fit/linky-core/lib/profileCache";
import { formatDisplayGeneralStatus } from "@linky-fit/linky-core/lib/nostrStatus";
import { useOpenContactPay } from "@linky-fit/linky-core/react/contacts/useContactActions";
import {
  useNostrStatusByNpub,
  useProxyPaymentCurrenciesOf,
} from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { useNostrPictureByNpub } from "@linky-fit/linky-core/react/contacts/useProfileCache";
import { useVerifiedNip05 } from "@linky-fit/linky-core/react/contacts/useVerifiedNip05";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { payWithCashuEnabledAtom } from "@linky-fit/linky-core/state/wallet/prefs";
import { FEEDBACK_CONTACT_NPUB } from "@linky-fit/linky-core/utils/constants";
import { getContactGroups } from "@linky-fit/linky-core/utils/contactGroups";
import {
  formatShortLightningAddress,
  formatShortNpub,
} from "@linky-fit/linky-core/utils/formatting";
import { normalizeNpubIdentifier } from "@linky-fit/linky-core/utils/nostrNpub";
import {
  Avatar,
  Button,
  IconButton,
  LoadingState,
  OptionTile,
  Pill,
  Row,
  Stack,
  Text,
} from "@linky-fit/ui";
import { Redirect } from "expo-router";
import { useMemo } from "react";
import { AppScreen } from "../navigation/AppScreen";
import { useNavigate, useRoute } from "../navigation/navigate";
import { useLoadedBalance } from "../wallet/useBalance";
import { routePath, type RouteOf } from "../navigation/routes";
import { useCopyText } from "./clipboard";
import { useRouteContact, type SavedContact } from "./useRouteContact";
import { useContactConversation } from "./useContactConversation";
import { useContactsNavigate } from "./useContactsNavigate";

/** A saved contact: who they are, how to reach them, and messaging and paying them. */
export function ContactScreen() {
  const { t } = useTranslation();
  const route = useRoute("contact");
  const contact = useRouteContact("contact");
  const conversationOf = useContactConversation();
  if (route === null || contact._tag === "NotFound")
    return <Redirect href={routePath({ kind: "contacts" })} />;
  return (
    <AppScreen
      route={route}
      up={
        contact._tag === "Found"
          ? (conversationOf(contact.value) ?? undefined)
          : undefined
      }
      trailing={
        <EditButton contact={contact._tag === "Found" ? contact.value : null} />
      }
    >
      {contact._tag === "Loading" ? (
        <LoadingState label={t("loading")} />
      ) : (
        <ContactDetail route={route} contact={contact.value} />
      )}
    </AppScreen>
  );
}

function EditButton({ contact }: { readonly contact: SavedContact | null }) {
  const { t } = useTranslation();
  const { push } = useNavigate();
  if (contact === null) return null;
  return (
    <IconButton
      icon="Pencil"
      size="sm"
      accessibilityLabel={t("editContact")}
      testID="contact-edit"
      onPress={() => push({ kind: "contactEdit", id: contact.id })}
    />
  );
}

function ContactDetail({
  route,
  contact,
}: {
  readonly route: RouteOf<"contact">;
  readonly contact: SavedContact;
}) {
  const { t } = useTranslation();
  const { kv } = useAtomValue(platformAtom);
  const { push } = useNavigate();
  const copyText = useCopyText();
  const pictures = useNostrPictureByNpub();
  const statuses = useNostrStatusByNpub();
  const currenciesOf = useProxyPaymentCurrenciesOf();
  const payWithCashuEnabled = useAtomValue(payWithCashuEnabledAtom);
  const openContactPay = useOpenContactPay(useContactsNavigate(route));
  const balance = useLoadedBalance();
  const npub = normalizeNpubIdentifier(contact.npub ?? "");
  const ln = (contact.lnAddress ?? "").trim();
  const verifiedNip05Npub = ln ? npub : null;
  // Contact pubkeys are watched, so the cached profile is authoritative.
  const claimedNip05 = useMemo(
    () =>
      verifiedNip05Npub
        ? loadCachedProfile(kv, verifiedNip05Npub)?.metadata.nip05
        : null,
    [kv, verifiedNip05Npub],
  );
  const verifiedNip05 = useVerifiedNip05(verifiedNip05Npub, claimedNip05);
  const name = (contact.name ?? "").trim();
  const groups = getContactGroups(contact);
  const canMessage = Boolean(npub);
  const verified =
    Boolean(verifiedNip05) && verifiedNip05?.toLowerCase() === ln.toLowerCase();
  const canPay = ln.length > 0 || (payWithCashuEnabled && canMessage);
  const canStartPay =
    balance !== null && balance.cashuBalance > 0 && !balance.cashuIsBusy;
  const isFeedbackContact = npub === FEEDBACK_CONTACT_NPUB;
  const showDonate = isFeedbackContact && isFeatureEnabled("supportLinky");
  const status = formatDisplayGeneralStatus({
    status: npub ? (statuses[npub] ?? null) : null,
    currencies: npub ? currenciesOf(npub) : [],
    providesLabel: t("contactStatusProvides"),
  });
  return (
    <Stack gap="$md" testID="contact-detail">
      <ReportWarning peer={npub} />
      <Stack alignItems="center" gap="$sm">
        <Avatar
          name={name}
          uri={contactPictureUrl(npub, pictures) ?? undefined}
          size="lg"
        />
        <Text variant="display" textAlign="center" numberOfLines={2}>
          {name || t("contact")}
        </Text>
        {status ? (
          <Text variant="label" color="$colorMuted" textAlign="center">
            {status}
          </Text>
        ) : null}
        {groups.length > 0 ? (
          <Row gap="$sm" flexWrap="wrap" justifyContent="center">
            {groups.map((group) => (
              <Pill key={group} label={group} tone="neutral" />
            ))}
          </Row>
        ) : null}
        {ln ? (
          <Button
            variant="ghost"
            size="sm"
            icon={verified ? "Check" : "Zap"}
            onPress={() => void copyText(ln)}
            aria-label={
              verified ? `${t("verifiedNip05")}: ${ln}` : t("lightningAddress")
            }
          >
            {formatShortLightningAddress(ln)}
          </Button>
        ) : null}
        {npub ? (
          <Button
            variant="ghost"
            size="sm"
            icon="Copy"
            onPress={() => void copyText(npub)}
            aria-label={`${t("copy")} ${t("npub")}`}
          >
            {formatShortNpub(npub)}
          </Button>
        ) : null}
      </Stack>
      {canPay || canMessage ? (
        <Row gap="$sm" alignItems="stretch" marginTop="$sm">
          {canMessage ? (
            <OptionTile
              flex={1}
              icon={isFeedbackContact ? "MessageCircle" : "MessageCircleMore"}
              label={isFeedbackContact ? t("feedback") : t("sendMessage")}
              onPress={() => push({ kind: "chat", id: contact.id })}
            />
          ) : null}
          {canPay ? (
            <OptionTile
              flex={1}
              icon={showDonate ? "HeartHandshake" : "HandCoins"}
              label={showDonate ? t("donate") : t("pay")}
              backgroundColor="$accentSoft"
              testID="contact-pay"
              disabled={!canStartPay}
              onPress={() => openContactPay(contact.id)}
            />
          ) : null}
        </Row>
      ) : null}
      <SafetyButton peer={npub} />
    </Stack>
  );
}
