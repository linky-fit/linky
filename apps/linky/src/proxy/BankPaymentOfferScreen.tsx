import { proxyContactsAtom } from "@linky-fit/linky-core/state/contacts/proxyContacts";
import { ReportWarning, SafetyButton } from "../contacts/Moderation";
import { RepayButton } from "./RepayButton";
import { encodeNpub, parsePubkey, type Pubkey } from "@linky-fit/linkstr";
import { useAtomValue } from "@linky-fit/linkstr-react";
import type { Translate } from "@linky-fit/linky-core/i18n/index";
import {
  bankPaymentOfferStatusTones,
  formatRemainingTime,
  getBankPaymentOfferStatusLabel,
  getUnmatchedBankPaymentOfferStatus,
} from "@linky-fit/linky-core/lib/bankPaymentOfferLabels";
import {
  buildPaymentRows,
  compareEntries,
  findOfferEntries,
  queuedBankPaymentOfferRecipients,
  type BankPaymentOfferEntry,
} from "@linky-fit/linky-core/lib/bankPaymentOfferEntries";
import { contactPictureUrl } from "@linky-fit/linky-core/lib/derivedProfile";
import { useNostrPictureByNpub } from "@linky-fit/linky-core/react/contacts/useProfileCache";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useBankOfferCommands } from "@linky-fit/linky-core/react/messages/useBankPaymentOffers";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { unknownNamesAtom } from "@linky-fit/linky-core/state/contacts/chatContacts";
import { contactsAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import {
  bankPaymentOfferMessagesAtom,
  contactPubkeysAtom,
} from "@linky-fit/linky-core/state/messages/bankOffers";
import { currentPubkeyAtom } from "@linky-fit/linky-core/state/session/session";
import type { LocalNostrMessage } from "@linky-fit/linky-core/types/appTypes";
import { isDeletedContact } from "@linky-fit/linky-core/utils/contactName";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
import {
  BANK_PAYMENT_OFFER_EXTENSION_SEC,
  bankPaymentOfferExpiresAtSec,
  decodeBankPaymentOffer,
  hasBankPaymentOfferTimedPhase,
  isBankPaymentOfferExpired,
  isTerminalBankPaymentOfferStatus,
  tryParseBankPayment,
  type BankOfferStatus,
  type BankOfferStep,
  type BankPaymentOfferCurrency,
} from "@linky-fit/proxy-payment";
import {
  Avatar,
  Button,
  Dialog,
  EmptyState,
  ListRow,
  Notice,
  Pill,
  Progress,
  QRCode,
  Row,
  Stack,
  Text,
  type Tone,
} from "@linky-fit/ui";
import { Redirect } from "expo-router";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useCopyText } from "../contacts/clipboard";
import { AppScreen } from "../navigation/AppScreen";
import { deviceSaltAtom } from "../navigation/deviceSalt";
import { useGoBack, useRoute, useRouteItem } from "../navigation/navigate";
import { paramId, routePath, upOf, type RouteOf } from "../navigation/routes";
import { bankPaymentOfferStorage } from "../platform/bankPaymentOfferStorage";
import {
  openSpdPaymentInBank,
  shareSpdPaymentQrJpeg,
} from "../platform/spdPayment";
import {
  PaymentConfirmationAttach,
  PaymentConfirmationView,
} from "./PaymentConfirmation";
import { DisplayAmount } from "../wallet/DisplayAmount";
import { useObserveOpenOffer } from "./openOffer";
import { useSingleFlight } from "../wallet/useSingleFlight";
import { useWalletCommands } from "../wallet/useWalletCommands";

type Route = RouteOf<"bankPaymentOffer">;

/** What a failed "Open in bank" or "Share JPG" tells the user, as the Vite app words it; null when the user dismissed the sheet. */
const openErrorText = (error: unknown, t: Translate): string | null => {
  if (error instanceof Error && error.name === "AbortError") return null;
  const message = error instanceof Error ? error.message : "";
  if (message === "spd-share-unavailable")
    return t("spdPaymentShareUnavailable");
  if (message === "spd-service-worker-unavailable")
    return t("spdPaymentServiceWorkerUnavailable");
  return t("spdPaymentOpenFailed");
};

const contactIdOf = (message: LocalNostrMessage) => message.contactId;

const offerIdOf = (message: LocalNostrMessage) =>
  decodeBankPaymentOffer(message.content)?.offerId ?? "";

interface OfferPerson {
  readonly name: string;
  readonly pictureUrl: string | null;
  /** Not in the user's contacts, which a "?" says beside the name. */
  readonly unknown: boolean;
}

/** One proxy payment offer as its offerer or one of its payers follows it. */
export function BankPaymentOfferScreen() {
  const route = useRoute("bankPaymentOffer");
  const offers = useAtomValue(bankPaymentOfferMessagesAtom);
  const chat = useRouteItem("bankPaymentOffer", "id", offers, contactIdOf);
  const offer = useRouteItem("bankPaymentOffer", "offerId", offers, offerIdOf);
  if (route === null || chat._tag === "NotFound" || offer._tag === "NotFound")
    return (
      <Redirect
        href={routePath((route && upOf(route)) ?? { kind: "contacts" })}
      />
    );
  if (chat._tag === "Loading" || offer._tag === "Loading") return null;
  return (
    <OfferDetail
      route={route}
      chatId={chat.value.contactId}
      offerId={offerIdOf(offer.value)}
    />
  );
}

const useNowMs = (ticking: boolean) => {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!ticking) return;
    const id = setInterval(() => setNowMs(Date.now()), 1_000);
    return () => clearInterval(id);
  }, [ticking]);
  return nowMs;
};

function OfferDetail({
  route,
  chatId,
  offerId,
}: {
  readonly route: Route;
  readonly chatId: string;
  readonly offerId: string;
}) {
  const { t } = useTranslation();
  const { formatDisplayedAmountText } = useDisplayAmounts();
  const { respondToBankPaymentOffer } = useBankOfferCommands();
  const walletCommands = useWalletCommands();
  const contacts = useAtomValue(contactsAtom);
  const mutual = useAtomValue(proxyContactsAtom);
  const ownPubkey = useAtomValue(currentPubkeyAtom);
  const offerMessages = useAtomValue(bankPaymentOfferMessagesAtom);
  const { contactIdFor, pubkeyFor } = useAtomValue(contactPubkeysAtom);
  const unknownNames = useAtomValue(unknownNamesAtom);
  const pictures = useNostrPictureByNpub();
  const copyText = useCopyText();
  const [errorText, setErrorText] = useState<string | null>(null);
  const [showPaymentRows, setShowPaymentRows] = useState(false);
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  useObserveOpenOffer(offerId);

  const offerEntries = useMemo(
    () => findOfferEntries(offerMessages, offerId),
    [offerMessages, offerId],
  );
  const entry =
    offerEntries.find(({ message }) => message.contactId.trim() === chatId) ??
    null;
  // The displayed countdown may be another payer's, so it ticks until the whole offer ended.
  const nowMs = useNowMs(
    entry !== null &&
      entry.info.status !== "settled" &&
      entry.info.status !== "canceled",
  );
  const nowSec = Math.floor(nowMs / 1_000);
  const isCreatedByMe =
    entry !== null &&
    ((entry.info.offererPublicKey ?? "").trim() === (ownPubkey ?? "").trim() ||
      entry.message.direction === "out");

  const selected =
    offerEntries.find(({ info }) => info.bankPaidAtSec !== null) ??
    offerEntries.find(({ info }) => info.spdPayload !== null);
  const closed = offerEntries.find(
    ({ info }) => info.status === "settled" || info.status === "canceled",
  );
  const activeEntry =
    closed ??
    selected ??
    offerEntries
      .filter(({ info }) => !isTerminalBankPaymentOfferStatus(info.status))
      .sort(compareEntries)
      .at(-1) ??
    entry;
  const timerEntry = isCreatedByMe ? activeEntry : entry;
  const accepting =
    selected ??
    (!closed && activeEntry?.info.status === "accepted" ? activeEntry : null);
  const takenChatId = isCreatedByMe ? accepting?.message.contactId : undefined;
  const salt = useAtomValue(deviceSaltAtom);
  const up = useMemo(
    () =>
      takenChatId !== undefined
        ? ({
            kind: "chat",
            id: paramId("chat", "id", takenChatId, salt),
          } as const)
        : isCreatedByMe
          ? ({ kind: "proxyPayments" } as const)
          : upOf(route),
    [isCreatedByMe, route, salt, takenChatId],
  );
  const goBack = useGoBack();

  const close = () => {
    bankPaymentOfferStorage.setBankPaymentOfferMinimized(chatId, offerId, true);
    goBack(route, up);
  };
  // A payer's settled offer has nothing left to show.
  const settledForPayer = entry?.info.status === "settled" && !isCreatedByMe;
  useEffect(() => {
    if (!settledForPayer) return;
    bankPaymentOfferStorage.setBankPaymentOfferMinimized(chatId, offerId, true);
    goBack(route, up);
  }, [chatId, goBack, offerId, route, settledForPayer, up]);

  const respond = async (
    message: LocalNostrMessage,
    status: BankOfferStep,
    options?: Parameters<typeof respondToBankPaymentOffer>[2],
  ) => {
    setErrorText(null);
    const sent = await respondToBankPaymentOffer(message, status, options);
    if (!sent) setErrorText(t("spdPaymentOfferFailed"));
    return sent;
  };
  const extend = useSingleFlight(async () => {
    const target = timerEntry;
    if (!target || !hasBankPaymentOfferTimedPhase(target.info.status)) return;
    // The offerer repeats the message that set the deadline; a payer has a step of their own.
    const ownStep =
      target.info.status === "bank_details_sent"
        ? "bank_details_sent"
        : "offered";
    const step = isCreatedByMe ? ownStep : "extended";
    for (const thread of isCreatedByMe && target.info.status === "offered"
      ? offerEntries
      : [target]) {
      if (thread.info.status !== target.info.status) continue;
      const expiresAtSec = thread.info.expiresAtSec;
      if (expiresAtSec === null || expiresAtSec <= nowSeconds()) continue;
      if (
        !(await respond(thread.message, step, {
          expiresAtSec: expiresAtSec + BANK_PAYMENT_OFFER_EXTENSION_SEC,
          withPush: isCreatedByMe,
        }))
      )
        break;
    }
  });
  // Accept and decline share one guard: the first tap's answer is final.
  const answering = useRef(false);
  const answerWith = async (status: "accepted" | "declined") => {
    if (answering.current || !entry) return;
    answering.current = true;
    try {
      const sent = await respond(entry.message, status);
      if (sent && status === "declined") goBack(route, up);
    } finally {
      answering.current = false;
    }
  };
  const accept = useSingleFlight(() => answerWith("accepted"));
  const decline = useSingleFlight(() => answerWith("declined"));
  const confirmPaid = useSingleFlight(async () => {
    if (!entry) return;
    await respond(entry.message, "bank_paid");
  });
  const cancel = useSingleFlight(async () => {
    if (!activeEntry) return;
    await respond(activeEntry.message, "canceled");
  });
  const bankApp = (open: (spdPayload: string) => Promise<void>) => async () => {
    const payload = (entry?.info.spdPayload ?? "").trim();
    if (
      !payload ||
      !entry ||
      entry.info.status !== "bank_details_sent" ||
      isBankPaymentOfferExpired(
        entry.info,
        entry.message.createdAtSec,
        nowSeconds(),
      )
    )
      return;
    setErrorText(null);
    await open(payload).catch((error: unknown) =>
      setErrorText(openErrorText(error, t)),
    );
  };
  const openInBank = useSingleFlight(bankApp(openSpdPaymentInBank));
  const shareJpeg = useSingleFlight(bankApp(shareSpdPaymentQrJpeg));

  const timer = (remainingSec: number) => (
    <Row gap="$xs" justifyContent="center" alignItems="center">
      <Text bold color="$colorSubtle">
        {formatRemainingTime(remainingSec, t)}
      </Text>
      <Button
        size="sm"
        variant="secondary"
        loading={extend.busy}
        disabled={remainingSec <= 0 || extend.busy}
        aria-label={t("bankPaymentOfferNeedMoreTime")}
        testID="bank-payment-offer-extend"
        onPress={() => void extend.run()}
      >
        {t("bankPaymentOfferExtendOneMinute")}
      </Button>
    </Row>
  );

  const frame = (children: ReactNode) => (
    <AppScreen
      route={route}
      onBack={close}
      trailing={
        entry?.message.direction === "in" ? (
          <SafetyButton compact peer={entry.message.pubkey} />
        ) : null
      }
    >
      <Stack gap="$lg" width="100%" maxWidth="$sheetWidth" alignSelf="center">
        {entry?.message.direction === "in" ? (
          <ReportWarning peer={entry.message.pubkey} />
        ) : null}
        {children}
      </Stack>
    </AppScreen>
  );

  const expired =
    timerEntry &&
    isBankPaymentOfferExpired(
      timerEntry.info,
      timerEntry.message.createdAtSec,
      nowSec,
    );
  const lateReport =
    entry &&
    !isCreatedByMe &&
    entry.info.spdPayload &&
    !entry.info.bankPaidAtSec &&
    (entry.info.status === "canceled" ||
      (expired && entry.info.status === "bank_details_sent")) ? (
      <Button
        loading={confirmPaid.busy}
        disabled={confirmPaid.busy}
        onPress={() => void confirmPaid.run()}
      >
        {t("bankPaymentOfferMarkPaid")}
      </Button>
    ) : null;
  if (
    !entry ||
    (expired &&
      !(isCreatedByMe && timerEntry?.info.status === "bank_details_sent"))
  )
    return frame(
      <>
        <ClosedOffer
          title={t("bankPaymentOfferExpiredTitle")}
          description={t("bankPaymentOfferExpiredDescription")}
          action={t("close")}
          onClose={close}
        />
        {lateReport}
        {errorText ? <Notice tone="danger" title={errorText} /> : null}
      </>,
    );

  const amountText = entry.info.amountSat
    ? formatDisplayedAmountText(entry.info.amountSat)
    : entry.info.amountText;
  const personOf = (peer: Pubkey | null): OfferPerson => {
    const npub = peer && encodeNpub(peer);
    const contactId = peer && contactIdFor(peer);
    const contact = contacts.find(({ id }) => id === contactId);
    return {
      name:
        contact?.name?.trim() ||
        (npub && unknownNames[npub]) ||
        t("unknownContactTitle"),
      pictureUrl: contactPictureUrl(npub, pictures),
      unknown: !contact || isDeletedContact(contact),
    };
  };
  const requester = personOf(pubkeyFor(entry.message.contactId));
  const remainingOf = (target: BankPaymentOfferEntry) => {
    const expiresAtSec = bankPaymentOfferExpiresAtSec(
      target.info,
      target.message.createdAtSec,
    );
    return expiresAtSec === null ? null : expiresAtSec - nowSec;
  };

  if (isCreatedByMe && activeEntry) {
    const remainingSec = remainingOf(activeEntry);
    const canSettle = activeEntry.info.status === "bank_paid";
    const canCancel =
      activeEntry.info.status !== "settled" &&
      activeEntry.info.status !== "canceled";
    const acceptingName = accepting
      ? personOf(pubkeyFor(accepting.message.contactId)).name
      : "";
    const owner = parsePubkey(ownPubkey ?? "");
    const record = owner
      ? bankPaymentOfferStorage
          .readBankPaymentOfferStaggerRecords(owner)
          .find((candidate) => candidate.offerId === offerId)
      : undefined;
    const queued = record
      ? queuedBankPaymentOfferRecipients(record, contacts, offerEntries)
      : [];
    const cancelLabel = t(
      canSettle ? "bankPaymentOfferNotPaid" : "bankPaymentOfferCancel",
    );
    return frame(
      <>
        <Stack alignItems="center" gap="$sm">
          <OfferAmount
            amount={activeEntry.info.amountSat ?? amountText}
            currency={activeEntry.info.currency}
          />
          <RecipientProgress status={activeEntry.info.status} t={t} />
          {remainingSec !== null ? timer(remainingSec) : null}
          {accepting ? (
            <MutedCopy>
              {acceptingName
                ? t("bankPaymentOfferProgressAcceptedByName").replace(
                    "{name}",
                    acceptingName,
                  )
                : t("bankPaymentOfferProgressAcceptedInfo")}
            </MutedCopy>
          ) : null}
        </Stack>
        <Stack gap="$xs">
          {offerEntries.map(({ message, info }) => {
            const status =
              getUnmatchedBankPaymentOfferStatus(info) ?? info.status;
            const label = getBankPaymentOfferStatusLabel(status, false, t);
            return (
              <OfferRecipientRow
                key={message.contactId}
                person={personOf(pubkeyFor(message.contactId))}
                status={status}
                label={
                  status === "canceled" && info.bankPaidAtSec
                    ? t("bankPaymentOfferStatusBankPaid") + " · " + label
                    : label
                }
              />
            );
          })}
          {queued.map(({ peer }) => (
            <OfferRecipientRow
              key={peer}
              person={personOf(peer)}
              status="queued"
              label={t("bankPaymentOfferStatusQueued")}
            />
          ))}
        </Stack>
        <PaymentConfirmationView
          chatId={selected?.message.contactId ?? activeEntry.message.contactId}
          offerId={offerId}
        />
        {canSettle ? (
          <RepayButton
            key={offerId}
            amountSat={activeEntry.info.amountSat ?? null}
            testID="bank-payment-offer-settle"
            onPay={async () => {
              if (activeEntry.info.status === "bank_paid")
                await walletCommands?.().settleBankPaymentOffer(
                  activeEntry.message,
                );
            }}
          />
        ) : null}
        {canCancel ? (
          <Button
            variant="secondary"
            icon="X"
            disabled={cancel.busy}
            testID="bank-payment-offer-cancel"
            onPress={() => setConfirmingCancel(true)}
          >
            {cancelLabel}
          </Button>
        ) : null}
        {errorText ? <Notice tone="danger" title={errorText} /> : null}
        <Dialog
          open={confirmingCancel}
          onOpenChange={setConfirmingCancel}
          title={t(
            canSettle
              ? "bankPaymentOfferNotPaidConfirmTitle"
              : "bankPaymentOfferCancelConfirmTitle",
          )}
          description={t(
            canSettle
              ? "bankPaymentOfferNotPaidConfirmBody"
              : "bankPaymentOfferCancelConfirmBody",
          )}
          actions={
            <>
              <Button
                variant="danger"
                testID="bank-payment-offer-cancel-confirm"
                onPress={() => {
                  setConfirmingCancel(false);
                  void cancel.run();
                }}
              >
                {cancelLabel}
              </Button>
              <Button
                variant="secondary"
                onPress={() => setConfirmingCancel(false)}
              >
                {t("back")}
              </Button>
            </>
          }
        />
      </>,
    );
  }

  if (entry.info.status === "canceled" && (entry.info.bankPaidAtSec ?? 0) > 0)
    return frame(
      <ClosedOffer
        title={t("bankPaymentOfferCanceledTitle")}
        amount={
          <OfferAmount
            amount={entry.info.amountSat ?? amountText}
            currency={entry.info.currency}
          />
        }
        description={t("bankPaymentOfferRejectedDescription").replace(
          "{name}",
          requester.name,
        )}
        action={t("chatImageBackToChat")}
        onClose={close}
      />,
    );
  if (entry.info.status === "accepted_by_other")
    return frame(
      <ClosedOffer
        title={t("bankPaymentOfferStatusAcceptedByOther")}
        description={t("bankPaymentOfferAcceptedByOther")}
        action={t("close")}
        onClose={close}
      />,
    );
  // A cancellation after the bank details went out keeps the pinned payload, so it never falls through to them.
  if (entry.info.status === "canceled")
    return frame(
      <>
        <ClosedOffer
          title={t("bankPaymentOfferCanceledTitle")}
          description={t("bankPaymentOfferCanceledDescription").replace(
            "{name}",
            requester.name,
          )}
          action={t("close")}
          onClose={close}
        />
        {lateReport}
        {errorText ? <Notice tone="danger" title={errorText} /> : null}
      </>,
    );

  const intro = (
    <RequesterIntro
      amount={entry.info.amountSat ?? amountText}
      currency={entry.info.currency}
      requester={requester}
      status={entry.info.status}
      t={t}
    />
  );
  const remainingSec = remainingOf(entry);

  if (entry.info.status === "offered" && entry.message.direction === "in") {
    const offerer = parsePubkey(entry.message.pubkey);
    const canAccept = offerer !== null && mutual.has(offerer);
    return frame(
      <>
        <Stack alignItems="center" gap="$md">
          {intro}
          {timer(remainingSec ?? 0)}
        </Stack>
        {errorText ? <Notice tone="danger" title={errorText} /> : null}
        <Stack gap="$sm">
          {!canAccept ? (
            <MutedCopy>{t("proxyPaymentsMutualOnly")}</MutedCopy>
          ) : null}
          <Button
            loading={accept.busy}
            disabled={!canAccept || accept.busy || decline.busy}
            testID="bank-payment-offer-accept"
            onPress={() => void accept.run()}
          >
            {t("bankPaymentOfferAccept")}
          </Button>
          <Button
            variant="secondary"
            loading={decline.busy}
            disabled={accept.busy || decline.busy}
            testID="bank-payment-offer-decline"
            onPress={() => void decline.run()}
          >
            {t("decline")}
          </Button>
        </Stack>
      </>,
    );
  }

  if (entry.info.status === "bank_details_sent" && !entry.info.spdPayload) {
    return frame(
      <ClosedOffer
        title={t("spdPaymentInvalid")}
        description={t("bankPaymentOfferInvalidInstructions").replace(
          "{name}",
          requester.name,
        )}
        action={t("chatImageBackToChat")}
        onClose={close}
      />,
    );
  }

  const payment =
    entry.info.status === "bank_details_sent" && entry.info.spdPayload
      ? tryParseBankPayment(entry.info.spdPayload)
      : null;
  if (
    !payment &&
    entry.info.status !== "accepted" &&
    entry.info.status !== "bank_paid"
  )
    return frame(<EmptyState title={t("spdPaymentInvalid")} />);

  if (entry.info.status === "bank_paid")
    return frame(
      <>
        <Stack alignItems="center" gap="$md">
          <StateTitle>{t("bankPaymentOfferWaitingForSatsTitle")}</StateTitle>
          <OfferAmount
            amount={entry.info.amountSat ?? amountText}
            currency={entry.info.currency}
          />
          <RecipientProgress status={entry.info.status} t={t} />
        </Stack>
        <PaymentConfirmationAttach
          chatId={chatId}
          offerId={offerId}
          entry={entry}
          onError={setErrorText}
        />
        <Stack alignItems="center" gap="$md">
          <MutedCopy>
            {t("bankPaymentOfferWaitingForSatsDescription").replace(
              "{name}",
              requester.name,
            )}
          </MutedCopy>
          {remainingSec !== null ? timer(remainingSec) : null}
        </Stack>
        {errorText ? <Notice tone="danger" title={errorText} /> : null}
      </>,
    );

  if (!payment)
    return frame(
      <Stack alignItems="center" gap="$md">
        {intro}
        <MutedCopy>
          {t("bankPaymentOfferDescriptionAcceptedIncoming").replace(
            "{amount}",
            amountText,
          )}
        </MutedCopy>
        {remainingSec !== null ? timer(remainingSec) : null}
      </Stack>,
    );

  const canConfirmPaid =
    entry.info.status === "bank_details_sent" &&
    entry.message.direction === "in";
  return frame(
    <>
      <Stack alignItems="center" gap="$xs">
        {intro}
        {remainingSec !== null ? timer(remainingSec) : null}
      </Stack>
      <Stack alignItems="center">
        <QRCode
          value={(entry.info.spdPayload ?? "").trim()}
          accessibilityLabel={t("bankPaymentOfferQr")}
        />
      </Stack>
      {/* Confirming the payment stays reachable without scrolling past the QR, so the field rows hide behind a toggle below. */}
      <Button
        icon="Check"
        loading={confirmPaid.busy}
        disabled={!canConfirmPaid || confirmPaid.busy}
        testID="bank-payment-offer-paid"
        onPress={() => void confirmPaid.run()}
      >
        {t("bankPaymentOfferMarkPaid")}
      </Button>
      <Button
        variant="secondary"
        icon={showPaymentRows ? "ChevronUp" : "ChevronDown"}
        aria-expanded={showPaymentRows}
        onPress={() => setShowPaymentRows((current) => !current)}
      >
        {t("bankPaymentOfferDetails")}
      </Button>
      {showPaymentRows ? (
        <Stack gap="$xs" testID="bank-payment-fields">
          {buildPaymentRows(payment, t).map((row) => (
            <ListRow
              key={row.key}
              testID="bank-payment-row"
              title={row.label}
              trailing={
                <Button
                  variant="ghost"
                  size="sm"
                  icon="Copy"
                  tooltip={t("copy")}
                  onPress={() => void copyText(row.value)}
                >
                  {row.value}
                </Button>
              }
            />
          ))}
        </Stack>
      ) : null}
      <Row gap="$sm">
        <Button
          flex={1}
          variant="secondary"
          icon="Landmark"
          loading={openInBank.busy}
          testID="bank-payment-offer-open-in-bank"
          onPress={() => void openInBank.run()}
        >
          {t("spdPaymentOpenInBank")}
        </Button>
        <Button
          flex={1}
          variant="secondary"
          icon="Share2"
          loading={shareJpeg.busy}
          testID="bank-payment-offer-share-jpg"
          onPress={() => void shareJpeg.run()}
        >
          {t("spdPaymentOpenWithJpg")}
        </Button>
      </Row>
      {errorText ? <Notice tone="danger" title={errorText} /> : null}
    </>,
  );
}

function StateTitle({ children }: { readonly children: string }) {
  return (
    <Text variant="heading" role="heading" textAlign="center">
      {children}
    </Text>
  );
}

function MutedCopy({ children }: { readonly children: string }) {
  return (
    <Text color="$colorMuted" textAlign="center">
      {children}
    </Text>
  );
}

function ClosedOffer({
  title,
  amount,
  description,
  action,
  onClose,
}: {
  readonly title: string;
  readonly amount?: ReactNode;
  readonly description: string;
  readonly action: string;
  readonly onClose: () => void;
}) {
  return (
    <>
      <Stack alignItems="center" gap="$md" paddingVertical="$xl">
        <StateTitle>{title}</StateTitle>
        {amount}
        <MutedCopy>{description}</MutedCopy>
      </Stack>
      <Button testID="bank-payment-offer-close" onPress={onClose}>
        {action}
      </Button>
    </>
  );
}

function OfferAmount({
  amount,
  currency,
}: {
  readonly amount: number | string;
  /** The bank transfer's currency; the amount stays in the display unit. */
  readonly currency: BankPaymentOfferCurrency | null;
}) {
  return (
    <Stack alignItems="center" gap="$xs">
      <DisplayAmount amount={amount} testID="bank-payment-amount" />
      {currency !== null ? (
        <Pill size="sm" label={currency} testID="bank-payment-currency" />
      ) : null}
    </Stack>
  );
}

function RequesterIntro({
  amount,
  currency,
  requester,
  status,
  t,
}: {
  readonly amount: number | string;
  readonly currency: BankPaymentOfferCurrency | null;
  readonly requester: OfferPerson;
  readonly status: BankOfferStatus;
  readonly t: Translate;
}) {
  const [before, after] = t("bankPaymentOfferRequestedBy")
    .split("{name}")
    .map((part) => part.trim());
  return (
    <Stack alignItems="center" gap="$sm" width="100%">
      <Avatar
        size="lg"
        name={requester.name}
        uri={requester.pictureUrl ?? undefined}
      />
      {requester.unknown ? (
        // The "?" belongs to the name, so the sentence is laid out around it.
        <Row
          flexWrap="wrap"
          columnGap="$xs"
          alignItems="center"
          justifyContent="center"
        >
          {before ? <Text variant="title">{before}</Text> : null}
          <Text variant="title" flexShrink={1}>
            {requester.name}
          </Text>
          <UnknownPill />
          {after ? <Text variant="title">{after}</Text> : null}
        </Row>
      ) : (
        <Text variant="title" textAlign="center">
          {t("bankPaymentOfferRequestedBy").replace("{name}", requester.name)}
        </Text>
      )}
      <OfferAmount amount={amount} currency={currency} />
      <RecipientProgress status={status} t={t} />
    </Stack>
  );
}

/** Marks someone who is not in the user's contacts, as in the contacts list. */
function UnknownPill() {
  return (
    // The pill aligns to the top of a row; its own box centers it.
    <Stack>
      <Pill size="sm" label="?" tone="warning" />
    </Stack>
  );
}

function RecipientProgress({
  status,
  t,
}: {
  readonly status: BankOfferStatus;
  readonly t: Translate;
}) {
  const accepted =
    status === "accepted" ||
    status === "bank_details_sent" ||
    status === "bank_paid" ||
    status === "settled";
  const paidFiat = status === "bank_paid" || status === "settled";
  // The offer exists, so its first phase is always done and the bar reads as progress.
  const steps = [
    { done: true, key: "offered", label: t("bankPaymentOfferProgressOffered") },
    {
      done: accepted,
      key: "accepted",
      label: t("bankPaymentOfferProgressAccept"),
    },
    {
      done: paidFiat,
      key: "fiat",
      label: t("bankPaymentOfferProgressBankPayment"),
    },
    {
      done: status === "settled",
      key: "bitcoin",
      label: t("bankPaymentOfferProgressSats"),
    },
  ];
  return (
    <Stack gap="$xs" width="100%">
      <Progress
        accessibilityLabel={t("bankPaymentOfferProgressTitle")}
        segments={steps.length}
        value={steps.filter((step) => step.done).length}
        max={steps.length}
      />
      <Row gap="$xs" alignItems="flex-start">
        {steps.map((step) => (
          <Text
            key={step.key}
            flex={1}
            variant="caption"
            bold
            textAlign="center"
            color={step.done ? "$colorSubtle" : "$colorMuted"}
          >
            {step.label}
          </Text>
        ))}
      </Row>
    </Stack>
  );
}

const STATUS_TONES: Record<BankOfferStatus | "queued", Tone> = {
  ...bankPaymentOfferStatusTones,
  queued: "neutral",
};

function OfferRecipientRow({
  person,
  status,
  label,
}: {
  readonly person: OfferPerson;
  readonly status: BankOfferStatus | "queued";
  readonly label: string;
}) {
  return (
    <ListRow
      testID={`bank-payment-offer-recipient-${status}`}
      leading={
        <Avatar name={person.name} uri={person.pictureUrl ?? undefined} />
      }
      title={
        <Row gap="$sm">
          <Text numberOfLines={1} flexShrink={1}>
            {person.name}
          </Text>
          {person.unknown ? <UnknownPill /> : null}
        </Row>
      }
      trailing={
        // The pill aligns to the top of a row; its own box centers it.
        <Stack>
          <Pill size="sm" label={label} tone={STATUS_TONES[status]} />
        </Stack>
      }
    />
  );
}
