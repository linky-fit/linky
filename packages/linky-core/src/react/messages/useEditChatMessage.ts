import {
  ClientId,
  EditMessageDraft,
  MessageText,
  OutboxRef,
  Pubkey,
  RumorId,
} from "@linky-fit/linkstr";
import { useLinkstrCommands } from "@linky-fit/linkstr-react";
import { Cause, Result, Exit, Schema } from "effect";
import React from "react";
import { reportChatFailure } from "../../lib/chatFailure";
import { makeLocalId } from "../../utils/validation";
import type {
  ContactIdentityRowLike,
  UpdateLocalNostrMessage,
} from "../../types/appTypes";
import type { EditChatContext } from "../../state/messages/chat";
import { resolveNostrChatIdentity } from "../../lib/contactIdentity";
import type { Translate } from "../../i18n/index";
import { LocalizedError } from "../../utils/localizedError";
import { browserReportsOffline } from "../../utils/browserState";

const isPubkey = Schema.is(Pubkey);
const isRumorId = Schema.is(RumorId);
const decodeMessageText = Schema.decodeUnknownResult(MessageText);

export type { EditChatContext };

interface UseEditChatMessageParams<
  TRoute extends { kind: string },
  TContact extends ContactIdentityRowLike,
> {
  chatDraft: string;
  chatSendIsBusy: boolean;
  currentNsec: string | null;
  editContext: EditChatContext | null;
  route: TRoute;
  selectedContact: TContact | null;
  setChatDraft: React.Dispatch<React.SetStateAction<string>>;
  setChatSendIsBusy: React.Dispatch<React.SetStateAction<boolean>>;
  setEditContext: React.Dispatch<React.SetStateAction<EditChatContext | null>>;
  setStatus: React.Dispatch<React.SetStateAction<string | null>>;
  t: Translate;
  updateLocalNostrMessage: UpdateLocalNostrMessage;
}

export const useEditChatMessage = <
  TRoute extends { kind: string },
  TContact extends ContactIdentityRowLike,
>({
  chatDraft,
  chatSendIsBusy,
  currentNsec,
  editContext,
  route,
  selectedContact,
  setChatDraft,
  setChatSendIsBusy,
  setEditContext,
  setStatus,
  t,
  updateLocalNostrMessage,
}: UseEditChatMessageParams<TRoute, TContact>) => {
  const { enqueueOutbox } = useLinkstrCommands();

  return React.useCallback(async () => {
    if (route.kind !== "chat") return;
    if (!selectedContact) return;
    if (!editContext) return;

    const editedFromId = editContext.rumorId.trim();
    if (!isRumorId(editedFromId)) return;

    const text = chatDraft.trim();
    if (!text) return;

    if (!currentNsec) {
      setStatus(t("profileMissingNpub"));
      return;
    }

    if (chatSendIsBusy) return;
    setChatSendIsBusy(true);

    try {
      const identity = await resolveNostrChatIdentity(
        currentNsec,
        selectedContact,
      );
      if (!identity || !isPubkey(identity.contactPubHex)) {
        setStatus(t("chatMissingContactNpub"));
        return;
      }
      const { contactPubHex, myPubHex } = identity;
      const content = decodeMessageText(text);
      if (Result.isFailure(content)) {
        throw new Error("invalid message text");
      }

      const clientId = ClientId.make(makeLocalId());
      const draft = new EditMessageDraft({
        to: contactPubHex,
        editOf: editedFromId,
        content: content.success,
        clientId,
      });
      // Queued before the row changes: a refused edit leaves the message and the text being edited as they were.
      const exit = await enqueueOutbox({
        op: { _tag: "chat.edit", draft },
        ref: OutboxRef.make(`message:${editContext.messageId}`),
      });
      if (Exit.isFailure(exit)) throw Cause.squash(exit.cause);
      // Text typed while the edit was being queued stays in the field, still editing.
      let typedOn = false;
      setChatDraft((current) => {
        typedOn = current !== chatDraft;
        return typedOn ? current : "";
      });
      if (!typedOn) setEditContext(null);

      const written = await updateLocalNostrMessage(editContext.messageId, {
        content: text,
        status: "pending",
        wrapId: `pending:edit:${clientId}`,
        pubkey: myPubHex,
        clientId,
        rumorId: editedFromId,
        isEdited: true,
        editedAtSec: exit.value.sentAt,
        editedFromId,
        originalContent: editContext.originalContent.trim()
          ? editContext.originalContent
          : null,
      });
      if (!written.ok)
        throw new LocalizedError("chatEditNotSaved", written.error);

      if (browserReportsOffline()) {
        setStatus(t("chatQueued"));
      }
    } catch (e) {
      setStatus(
        t(
          reportChatFailure("edit", e, "chatEditFailed", {
            message: editedFromId,
          }),
        ),
      );
    } finally {
      setChatSendIsBusy(false);
    }
  }, [
    chatDraft,
    chatSendIsBusy,
    currentNsec,
    editContext,
    enqueueOutbox,
    route.kind,
    selectedContact,
    setChatDraft,
    setChatSendIsBusy,
    setEditContext,
    setStatus,
    t,
    updateLocalNostrMessage,
  ]);
};
