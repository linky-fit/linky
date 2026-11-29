import type { ContactId } from "@linky-fit/linksync";
import { useAtom, useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import { contactPictureUrl } from "@linky-fit/linky-core/lib/derivedProfile";
import { useNostrPictureByNpub } from "@linky-fit/linky-core/react/contacts/useProfileCache";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import {
  usePaidOverlayCommands,
  usePushToast,
  useSetStatus,
} from "@linky-fit/linky-core/react/shell";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useRememberFirstPayment } from "@linky-fit/linky-core/react/wallet/paymentUi";
import { useContactPayMethod } from "@linky-fit/linky-core/react/wallet/useContactPayMethod";
import { useContactPayments } from "@linky-fit/linky-core/react/wallet/useContactPayments";
import {
  getLnurlPayAmountRangeError,
  useLnurlPayPreview,
} from "@linky-fit/linky-core/react/wallet/useLnurlPayPreview";
import { useLnAddressPayDraft } from "@linky-fit/linky-core/react/wallet/usePaymentDrafts";
import {
  contactsAtom,
  contactsLoadedAtom,
} from "@linky-fit/linky-core/state/contacts/readModel";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import {
  contactPayMethodAtom,
  contactPaymentIntentAtom,
  lnAddressPayTargetAtom,
  payAmountAtom,
} from "@linky-fit/linky-core/state/wallet/contactPay";
import { payWithCashuEnabledAtom } from "@linky-fit/linky-core/state/wallet/prefs";
import { walletOpRunningAtom } from "@linky-fit/linky-core/state/wallet/opQueue";
import { normalizeNpubIdentifier } from "@linky-fit/linky-core/utils/nostrNpub";
import {
  Avatar,
  Button,
  EmptyState,
  IconButton,
  LoadingState,
  Notice,
  Row,
  Stack,
  Text,
} from "@linky-fit/ui";
import { Redirect } from "expo-router";
import { useEffect, useState } from "react";
import { AppScreen } from "../navigation/AppScreen";
import { useNavigate, useRoute, useRouteItem } from "../navigation/navigate";
import { routePath, upOf } from "../navigation/routes";
import { LightningFeeHint } from "./LightningFeeHint";
import { LnurlPayPreviewNotices } from "./LnurlPayPreviewNotices";
import { PaymentAmountPanel } from "./PaymentAmountPanel";
import { useLoadedBalance } from "./useBalance";
import { useMintMoveOffer } from "./useMintMoveOffer";

const useContactsList = () => useAtomValue(contactsAtom);
type Contact = ReturnType<typeof useContactsList>[number];

const idOf = (contact: Contact) => contact.id;
const NO_BANK_OFFER = () => null;
const NOT_CANCELED = () => false;
const NO_BANK_RESPONSE = async () => false;

/** Pays a saved contact by token over a message or over their lightning address, as the contact allows. */
export function ContactPayScreen() {
  const { t } = useTranslation();
  const route = useRoute("contactPay");
  const contacts = useContactsList();
  const loaded = useAtomValue(contactsLoadedAtom);
  const contact = useRouteItem(
    "contactPay",
    "id",
    loaded ? contacts : null,
    idOf,
  );
  const balance = useLoadedBalance();
  if (route === null || contact._tag === "NotFound")
    return (
      <Redirect
        href={routePath((route && upOf(route)) ?? { kind: "contacts" })}
      />
    );
  return (
    <AppScreen route={route}>
      {contact._tag === "Loading" || balance === null ? (
        <LoadingState label={t("loading")} />
      ) : (
        <PayContact
          key={contact.value.id}
          contact={contact.value}
          cashuBalance={balance.cashuBalance}
          cashuBalanceAfterMelt={balance.cashuBalanceAfterMelt}
        />
      )}
    </AppScreen>
  );
}

function PayContact({
  contact,
  cashuBalance,
  cashuBalanceAfterMelt,
}: {
  readonly contact: Contact;
  readonly cashuBalance: number;
  readonly cashuBalanceAfterMelt: number;
}) {
  const { t } = useTranslation();
  const { formatDisplayedAmountParts, formatDisplayedAmountText } =
    useDisplayAmounts();
  const { config } = useAtomValue(platformAtom);
  const { push } = useNavigate();
  const pushToast = usePushToast();
  const setStatus = useSetStatus();
  const { dismissPaymentSending, showPaidOverlay, showPaymentSending } =
    usePaidOverlayCommands();
  const rememberFirstPayment = useRememberFirstPayment();
  const offerMove = useMintMoveOffer();
  const contacts = useContactsList();
  const walletOpRunning = useAtomValue(walletOpRunningAtom);
  const payWithCashuEnabled = useAtomValue(payWithCashuEnabledAtom);
  const intent = useAtomValue(contactPaymentIntentAtom);
  const [method, setMethod] = useAtom(contactPayMethodAtom);
  const [payAmount, setPayAmount] = useAtom(payAmountAtom);
  const setLnAddressTarget = useAtomSet(lnAddressPayTargetAtom);
  const { setLnAddressPay } = useLnAddressPayDraft();
  const pictureByNpub = useNostrPictureByNpub();
  const [note, setNote] = useState("");

  const ln = (contact.lnAddress ?? "").trim();
  const npub = normalizeNpubIdentifier(contact.npub ?? "");
  useContactPayMethod({
    payWithCashuEnabled,
    routeKind: "contactPay",
    selectedContactLnAddress: ln,
    selectedContactNpub: npub ?? "",
    setContactPayMethod: setMethod,
  });
  const { paySelectedContact } = useContactPayments({
    cashuBalance,
    contactPayMethod: method,
    contacts,
    dismissPaymentSending,
    formatDisplayedAmountParts,
    getBankPaymentOfferForSettlement: NO_BANK_OFFER,
    isBankPaymentOfferCanceled: NOT_CANCELED,
    openChat: (id: ContactId) => push({ kind: "chat", id }),
    openLnAddressPay: (lnAddress) => {
      setLnAddressTarget(lnAddress);
      push({ kind: "lnAddressPay" });
    },
    payAmount,
    pushToast,
    rememberFirstPayment,
    reportShortfall: (shortfall) => {
      if (shortfall._tag === "NeedsMintMove") offerMove(shortfall);
      else setStatus(t("payInsufficient"));
    },
    respondToBankPaymentOfferWithGroupState: NO_BANK_RESPONSE,
    routeKind: "contactPay",
    selectedContact: contact,
    setLnAddressPay,
    setStatus,
    showPaidOverlay,
    showPaymentSending,
    t,
    walletOpRunning,
  });

  const canUseCashu = payWithCashuEnabled && Boolean(npub);
  const canUseLightning = Boolean(ln);
  const showToggle = canUseCashu && canUseLightning;
  const payMethod =
    method === "lightning" || method === "cashu"
      ? method
      : canUseCashu
        ? "cashu"
        : "lightning";
  const lightningActive = payMethod === "lightning" && ln !== "";
  const lnurlPreview = useLnurlPayPreview(
    lightningActive ? ln : "",
    config.lnurlProxyOrigin,
  );
  const { fixedAmountSat } = lnurlPreview;
  useEffect(() => {
    if (fixedAmountSat === null) return;
    const next = String(fixedAmountSat);
    setPayAmount((current) => (current === next ? current : next));
  }, [fixedAmountSat, setPayAmount]);

  if (intent === "request") return <EmptyState title={t("screenNotBuilt")} />;

  const amountSat = Number.parseInt(payAmount.trim(), 10);
  const validAmount =
    Number.isFinite(amountSat) && amountSat > 0 ? amountSat : 0;
  const lnurlRangeError = lightningActive
    ? getLnurlPayAmountRangeError(lnurlPreview.preview, amountSat, t)
    : null;
  // A token's memo always travels; a Lightning payment carries a note only where the recipient accepts a LUD-12 comment.
  const commentAllowed = lightningActive
    ? (lnurlPreview.preview?.commentAllowed ?? 0)
    : 0;
  const noteInput = !lightningActive
    ? { maxLength: Number.MAX_SAFE_INTEGER, onChange: setNote, value: note }
    : commentAllowed > 0
      ? { maxLength: commentAllowed, onChange: setNote, value: note }
      : undefined;
  const invalid =
    (payMethod === "lightning" ? !ln : !canUseCashu) ||
    validAmount <= 0 ||
    validAmount > cashuBalanceAfterMelt ||
    (lightningActive &&
      (lnurlPreview.loading ||
        lnurlPreview.error !== null ||
        lnurlRangeError !== null));
  const methodLabel = payMethod === "lightning" ? "Lightning" : "Cashu";

  return (
    <PaymentAmountPanel
      amount={payAmount}
      amountHint={
        lightningActive && validAmount > 0 ? (
          <LightningFeeHint amountSat={validAmount} />
        ) : null
      }
      busy={walletOpRunning}
      header={
        <Stack alignItems="center" gap="$xs">
          <Avatar
            name={contact.name ?? ""}
            uri={contactPictureUrl(npub, pictureByNpub) ?? undefined}
            size="md"
          />
          {contact.name || showToggle ? (
            <Row gap="$xs">
              {contact.name ? (
                <Text variant="title" numberOfLines={1} flexShrink={1}>
                  {contact.name}
                </Text>
              ) : null}
              <IconButton
                icon={payMethod === "lightning" ? "Zap" : "Bean"}
                accessibilityLabel={methodLabel}
                testID="contact-pay-method"
                size="sm"
                variant={showToggle ? "secondary" : "ghost"}
                disabled={!showToggle}
                onPress={() =>
                  setMethod(payMethod === "lightning" ? "cashu" : "lightning")
                }
                tooltip={showToggle ? methodLabel : undefined}
              />
            </Row>
          ) : null}
          <Button
            variant="ghost"
            size="sm"
            disabled={cashuBalance <= 0}
            onPress={() => setPayAmount(String(cashuBalance))}
          >
            {`${t("availablePrefix")} ${formatDisplayedAmountText(cashuBalance)}`}
          </Button>
        </Stack>
      }
      note={noteInput}
      notices={
        <>
          {payMethod === "cashu" && !payWithCashuEnabled ? (
            <Notice tone="danger" title={t("payWithCashuDisabled")} />
          ) : null}
          {payMethod === "cashu" && !npub ? (
            <Notice tone="danger" title={t("chatMissingContactNpub")} />
          ) : null}
          {payMethod === "lightning" && !ln ? (
            <Notice tone="danger" title={t("payMissingLn")} />
          ) : null}
          {lightningActive ? (
            <LnurlPayPreviewNotices
              error={lnurlPreview.error}
              loading={lnurlPreview.loading}
              preview={lnurlPreview.preview}
            />
          ) : null}
        </>
      }
      onAmountChange={setPayAmount}
      onSubmit={() =>
        paySelectedContact({ note: noteInput ? note.trim() || null : null })
      }
      submitDisabled={invalid}
      submitBlockedReason={
        lnurlRangeError ??
        (validAmount > cashuBalanceAfterMelt ? t("payInsufficient") : undefined)
      }
    />
  );
}
