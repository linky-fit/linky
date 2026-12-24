import { ReportWarning } from "../contacts/Moderation";
import { PaymentBalance } from "./PaymentMint";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { decodeNpub } from "@linky-fit/linkstr";
import { Exit } from "effect";
import type { ContactId } from "@linky-fit/linksync";
import {
  useLinkstrCommands,
  useAtom,
  useAtomSet,
  useAtomSuspense,
  useAtomValue,
} from "@linky-fit/linkstr-react";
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
import { useSendChatMessage } from "@linky-fit/linky-core/react/messages/useSendChatMessage";
import { useRequestMintUrls } from "@linky-fit/linky-core/react/wallet/useRequestMintUrls";
import { useContactPaymentRequest } from "@linky-fit/linky-core/react/wallet/useContactPaymentRequest";
import { useContactPayMethod } from "@linky-fit/linky-core/react/wallet/useContactPayMethod";
import { usePaymentLog } from "@linky-fit/linky-core/react/wallet/useWalletStorage";
import { chatSendBusyAtom } from "@linky-fit/linky-core/state/messages/chat";
import { chatWritesAtom } from "@linky-fit/linky-core/state/messages/chatWrites";
import {
  currentNpubAtom,
  currentPubkeyAtom,
} from "@linky-fit/linky-core/state/session/session";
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
  IconButton,
  LoadingState,
  Notice,
  Row,
  Stack,
  Text,
} from "@linky-fit/ui";
import { Redirect } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { useContactConversation } from "../contacts/useContactConversation";
import { AppScreen } from "../navigation/AppScreen";
import { useNavigate, useRoute, useRouteItem } from "../navigation/navigate";
import { routePath, upOf } from "../navigation/routes";
import { LightningFeeHint } from "./LightningFeeHint";
import { LnurlPayPreviewNotices } from "./LnurlPayPreviewNotices";
import { PaymentAmountPanel } from "./PaymentAmountPanel";
import { useLoadedBalance } from "./useBalance";
import { mintMoveOfferAtom, useMintMoveOffer } from "./useMintMoveOffer";

const useContactsList = () => useAtomValue(contactsAtom);
type Contact = ReturnType<typeof useContactsList>[number];

const idOf = (contact: Contact) => contact.id;
const NO_BANK_OFFER = () => null;
const NOT_CANCELED = () => false;
const NO_BANK_RESPONSE = async () => false;
const NOTHING = () => {};
const NO_REPLY = () => null;
const CONTACT_PAY_ROUTE = { kind: "contactPay" } as const;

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
  const conversationOf = useContactConversation();
  if (route === null || contact._tag === "NotFound")
    return (
      <Redirect
        href={routePath((route && upOf(route)) ?? { kind: "contacts" })}
      />
    );
  return (
    <AppScreen
      route={route}
      up={
        contact._tag === "Found"
          ? (conversationOf(contact.value) ?? undefined)
          : undefined
      }
    >
      {contact._tag === "Loading" ? (
        <LoadingState label={t("loading")} />
      ) : (
        <PayContact key={contact.value.id} contact={contact.value} />
      )}
    </AppScreen>
  );
}

function PayContact({ contact }: { readonly contact: Contact }) {
  const { t } = useTranslation();
  const balance = useLoadedBalance();
  const cashuBalance = balance?.cashuBalance ?? 0;
  const { formatDisplayedAmountParts } = useDisplayAmounts();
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
  const [sendsAll, setSendsAll] = useState(false);

  const ln = (contact.lnAddress ?? "").trim();
  const npub = normalizeNpubIdentifier(contact.npub ?? "");
  useContactPayMethod({
    payWithCashuEnabled,
    routeKind: "contactPay",
    selectedContactLnAddress: ln,
    selectedContactNpub: npub ?? "",
    setContactPayMethod: setMethod,
  });
  const setPeerMove = useAtomSet(mintMoveOfferAtom);
  const { paySelectedContact } = useContactPayments({
    offerPeerMove: (move) => setPeerMove({ move }),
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
    setLnAddressPay: (pay) => setLnAddressPay({ ...pay, sendsAll }),
    setStatus,
    showPaidOverlay,
    showPaymentSending,
    t,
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
  const { fetchPeerPreferences } = useLinkstrCommands();
  const [noDmInbox, setNoDmInbox] = useState(false);
  useEffect(() => {
    const peer = payMethod === "cashu" && npub ? decodeNpub(npub) : null;
    if (!peer) return;
    let active = true;
    void fetchPeerPreferences(peer).then((exit) => {
      if (!active || Exit.isFailure(exit)) return;
      setNoDmInbox(!exit.value.dmRelays.length);
    });
    return () => {
      active = false;
    };
  }, [npub, payMethod, fetchPeerPreferences]);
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

  if (!balance) return <LoadingState label={t("loading")} />;
  const { cashuBalanceAfterMelt } = balance;
  if (intent === "request")
    return (
      <RequestContact
        contact={contact}
        pictureUrl={contactPictureUrl(npub, pictureByNpub)}
      />
    );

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
      tourTarget="pay-step3"
      amount={payAmount}
      amountHint={
        lightningActive && validAmount > 0 ? (
          <LightningFeeHint amountSat={validAmount} />
        ) : null
      }
      busy={walletOpRunning}
      header={
        <Stack alignItems="center" gap="$xs">
          <ReportWarning peer={npub} />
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
          <PaymentBalance
            amount={cashuBalance}
            onMax={(amount) => {
              setPayAmount(amount);
              setSendsAll(true);
            }}
            disabled={walletOpRunning}
          />
        </Stack>
      }
      note={noteInput}
      notices={
        <>
          {payMethod === "cashu" && !payWithCashuEnabled ? (
            <Notice tone="danger" title={t("payWithCashuDisabled")} />
          ) : null}
          {payMethod === "cashu" && noDmInbox ? (
            <Text variant="caption">{t("noDmInbox")}</Text>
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
              onRetry={lnurlPreview.retry}
              preview={lnurlPreview.preview}
            />
          ) : null}
        </>
      }
      onAmountChange={(amount) => {
        setPayAmount(amount);
        setSendsAll(false);
      }}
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

/** Asks a saved contact to pay an amount, by a NUT-18 payment request message in their conversation. */
function RequestContact({
  contact,
  pictureUrl,
}: {
  readonly contact: Contact;
  readonly pictureUrl: string | null;
}) {
  const { t } = useTranslation();
  const { replace } = useNavigate();
  const setStatus = useSetStatus();
  const [payAmount, setPayAmount] = useAtom(payAmountAtom);
  const [note, setNote] = useState("");
  const chatWrites = useAtomSuspense(chatWritesAtom).value;
  const [chatSendIsBusy, setChatSendIsBusy] = useAtom(chatSendBusyAtom);
  const sendChatMessage = useSendChatMessage({
    appendLocalNostrMessage: chatWrites.appendLocalNostrMessage,
    attachedListing: null,
    chatDraft: "",
    chatSendIsBusy,
    clearAttachedListing: NOTHING,
    currentPubkey: useAtomValue(currentPubkeyAtom),
    route: CONTACT_PAY_ROUTE,
    replyContext: null,
    readReplyContext: NO_REPLY,
    selectedContact: contact,
    setReplyContext: NOTHING,
    setChatDraft: NOTHING,
    setChatSendIsBusy,
    setStatus,
    t,
    takeBackMessage: chatWrites.takeBackMessage,
    triggerChatScrollToBottom: NOTHING,
    updateLocalNostrMessage: chatWrites.updateLocalNostrMessage,
    privateImages: null,
  });
  // The screen stays pressable while the stack animates it away, so a request that went out stays sent.
  const requested = useRef(false);
  const requestMints = useRequestMintUrls();
  const requestContact = useContactPaymentRequest({
    requestMints,
    currentNpub: useAtomValue(currentNpubAtom),
    leaveTo: (kind, id) => {
      requested.current = true;
      replace({ kind, id });
    },
    logPaymentEvent: usePaymentLog().logPaymentEvent,
    payAmount,
    contactId: contact.id,
    selectedContact: contact,
    sendChatMessage,
    setStatus,
    t,
  });
  const { push } = useNavigate();
  if (!requestMints.length)
    return (
      <Button onPress={() => push({ kind: "mints" })}>
        {t("mintChooseDefault")}
      </Button>
    );
  const npub = normalizeNpubIdentifier(contact.npub ?? "");
  const amountSat = Number.parseInt(payAmount.trim(), 10);
  return (
    <PaymentAmountPanel
      tourTarget="pay-step3"
      amount={payAmount}
      busy={chatSendIsBusy}
      header={
        <Stack alignItems="center" gap="$xs">
          <Avatar
            name={contact.name ?? ""}
            uri={pictureUrl ?? undefined}
            size="md"
          />
          {contact.name ? (
            <Text variant="title" numberOfLines={1}>
              {contact.name}
            </Text>
          ) : null}
          <Text color="$colorMuted" textAlign="center">
            {t("requestPaymentHint")}
          </Text>
        </Stack>
      }
      note={{
        maxLength: Number.MAX_SAFE_INTEGER,
        onChange: setNote,
        value: note,
      }}
      notices={
        npub ? null : (
          <Notice tone="danger" title={t("chatMissingContactNpub")} />
        )
      }
      onAmountChange={setPayAmount}
      onSubmit={async () => {
        if (!requested.current)
          await requestContact({ note: note.trim() || null });
      }}
      submitDisabled={!npub || !Number.isFinite(amountSat) || amountSat <= 0}
      submitIcon="Request"
      submitLabel={t("requestPaymentSend")}
    />
  );
}
