import { Atom, RegistryContext, useAtomValue } from "@linky-fit/linkstr-react";
import {
  findPaymentConfirmation,
  type BankPaymentOfferEntry,
} from "@linky-fit/linky-core/lib/bankPaymentOfferEntries";
import { isPrivatePdfPayload } from "@linky-fit/linky-core/lib/privateImageMessage";
import { getChatAttachmentRejection } from "@linky-fit/linky-core/lib/privateImageUpload";
import { useChatContactById } from "@linky-fit/linky-core/react/contacts/useChatContact";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { bankPaymentOfferMessagesAtom } from "@linky-fit/linky-core/state/messages/bankOffers";
import { chatMessagesAtom } from "@linky-fit/linky-core/state/messages/readModel";
import { currentPubkeyAtom } from "@linky-fit/linky-core/state/session/session";
import {
  Button,
  FileAttachment,
  ImageAttachment,
  Stack,
  Text,
} from "@linky-fit/ui";
import { useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useChatActions } from "../chat/useChatActions";
import { PrivateFileBubble } from "../files/PrivateFileBubble";
import { PrivateImageBubble } from "../files/PrivateImageBubble";
import { usePickFiles } from "../files/usePickFiles";
import { releaseStagedFile } from "../platform/pickedFiles";
import type { StagedFile } from "../platform/stagedFile";

const noop = () => {};

/**
 * Offers whose confirmation is on its way, by identity and offer, from the
 * attach until the send fails or the confirmation is in the chat, however
 * often the offer is left and reopened meanwhile.
 */
const confirmingOffersAtom = Atom.keepAlive(
  Atom.make<ReadonlySet<string>>(new Set<string>()),
);

/** The payer's confirmation of a proxy payment's bank transfer: an image or PDF replying to the offer. */
const usePaymentConfirmation = (chatId: string, offerId: string) => {
  const offerMessages = useAtomValue(bankPaymentOfferMessagesAtom);
  const chatMessages = useAtomValue(chatMessagesAtom(chatId));
  return useMemo(
    () => findPaymentConfirmation(offerMessages, chatMessages, chatId, offerId),
    [chatId, chatMessages, offerId, offerMessages],
  );
};

/** The confirmation the payer attached, as the offer's both sides see it. */
export function PaymentConfirmationView({
  chatId,
  offerId,
}: {
  readonly chatId: string;
  readonly offerId: string;
}) {
  const { t } = useTranslation();
  const confirmation = usePaymentConfirmation(chatId, offerId);
  if (confirmation === null) return null;
  const rumorId = (confirmation.message.rumorId ?? "").trim() || null;
  return (
    <Stack alignItems="center" gap="$sm" width="100%">
      <Text bold>{t("bankPaymentOfferConfirmation")}</Text>
      {isPrivatePdfPayload(confirmation.payload) ? (
        <PrivateFileBubble
          payload={confirmation.payload}
          rumorId={rumorId}
          shown
        />
      ) : (
        <PrivateImageBubble
          payload={confirmation.payload}
          rumorId={rumorId}
          shown
        />
      )}
    </Stack>
  );
}

interface PendingConfirmation {
  readonly fileName: string;
  readonly previewUri: string | null;
}

/**
 * The payer's confirmation: the one sent, the one being sent, or attaching
 * one, which goes once as a reply to the offer; a failed send says why and
 * offers attaching again.
 */
export function PaymentConfirmationAttach({
  chatId,
  offerId,
  entry,
  onError,
}: {
  readonly chatId: string;
  readonly offerId: string;
  readonly entry: BankPaymentOfferEntry;
  readonly onError: (message: string | null) => void;
}) {
  const { t } = useTranslation();
  const contact = useChatContactById(chatId);
  const chatMessages = useAtomValue(chatMessagesAtom(chatId));
  const actions = useChatActions(chatId, contact, chatMessages, noop);
  const confirmation = usePaymentConfirmation(chatId, offerId);
  const [pending, setPending] = useState<PendingConfirmation | null>(null);
  const registry = useContext(RegistryContext);
  const confirmingKey = `${useAtomValue(currentPubkeyAtom)}\n${offerId}`;
  const attaching = useAtomValue(confirmingOffersAtom).has(confirmingKey);
  const releaseGuard = useCallback(() => {
    const confirming = new Set(registry.get(confirmingOffersAtom));
    confirming.delete(confirmingKey);
    registry.set(confirmingOffersAtom, confirming);
  }, [confirmingKey, registry]);
  useEffect(() => {
    if (!confirmation) return;
    setPending(null);
    releaseGuard();
  }, [confirmation, releaseGuard]);

  const attach = useCallback(
    async (file: StagedFile) => {
      const confirming = registry.get(confirmingOffersAtom);
      const confirmed = findPaymentConfirmation(
        registry.get(bankPaymentOfferMessagesAtom),
        registry.get(chatMessagesAtom(chatId)),
        chatId,
        offerId,
      );
      if (confirming.has(confirmingKey) || confirmed !== null) {
        releaseStagedFile(file);
        return;
      }
      const rejection = getChatAttachmentRejection(file);
      if (rejection) {
        releaseStagedFile(file);
        onError(t(rejection));
        return;
      }
      onError(null);
      registry.set(
        confirmingOffersAtom,
        new Set(confirming).add(confirmingKey),
      );
      setPending({ fileName: file.name, previewUri: file.previewUri });
      let sent = false;
      try {
        sent = await actions.sendFileReply(file, entry.message);
      } finally {
        releaseStagedFile(file);
        // A sent confirmation keeps the guard until the conversation shows it.
        if (!sent) {
          setPending(null);
          releaseGuard();
        }
      }
    },
    [
      actions,
      chatId,
      confirmingKey,
      entry.message,
      offerId,
      onError,
      registry,
      releaseGuard,
      t,
    ],
  );
  const picker = usePickFiles(
    {
      title: t("bankPaymentOfferAttachConfirmation"),
      multiple: false,
      accept: "imagesAndPdf",
    },
    useCallback(
      (files: ReadonlyArray<StagedFile>) => {
        const [file] = files;
        if (file) void attach(file);
      },
      [attach],
    ),
  );

  if (confirmation)
    return <PaymentConfirmationView chatId={chatId} offerId={offerId} />;
  if (pending)
    return (
      <Stack alignItems="center" gap="$sm" width="100%">
        <Text bold>{t("bankPaymentOfferConfirmation")}</Text>
        {pending.previewUri ? (
          <ImageAttachment
            uri={pending.previewUri}
            accessibilityLabel={t("bankPaymentOfferConfirmation")}
            errorLabel={t("chatImageLoadFailed")}
          />
        ) : (
          <FileAttachment name={pending.fileName} />
        )}
      </Stack>
    );
  return (
    <>
      {picker.sheet}
      <Button
        icon="ImagePlus"
        loading={attaching}
        testID="bank-payment-offer-attach-confirmation"
        onPress={picker.pick}
      >
        {t("bankPaymentOfferAttachConfirmation")}
      </Button>
    </>
  );
}
