import {
  ClientId,
  decodeNpub,
  encodeNpub,
  Emoji,
  GroupActionDraft,
  GroupImageDraft,
  GroupMessageDraft,
  type GroupSendDraft,
  type PrivateImage,
  GroupMessageReceived,
  MessageText,
  sharedListingMessageText,
  UnixSeconds,
  type Pubkey,
  type SharedListing,
} from "@linky-fit/linkstr";
import {
  RegistryContext,
  useAtom,
  useAtomSuspense,
  useAtomValue,
  useLinkstrCommands,
} from "@linky-fit/linkstr-react";
import type { ContactId } from "@linky-fit/linksync";
import { Cause, Exit, Option } from "effect";
import { Atom } from "effect/reactivity";
import { useContext, useMemo } from "react";
import { reportAppLog } from "../../inspector/appLog";
import type { I18nKey } from "../../i18n/index";
import { buildUnknownContactId } from "../../lib/contactIdentity";
import { deriveDefaultProfile } from "../../lib/derivedProfile";
import {
  groupConversations,
  groupId,
  isGroupPayment,
  storeGroupMessage,
  type GroupConversation,
  type GroupText,
} from "../../lib/groupConversations";
import { groupPublications } from "../../lib/messagePublications";
import { useChatDraft } from "./useChatComposer";
import { useRecordPublications } from "./useMessagePublications";
import { blockListAtom } from "../../state/contacts/blockList";
import { unknownNamesAtom } from "../../state/contacts/chatContacts";
import { contactsAtom } from "../../state/contacts/readModel";
import { groupMessageRowsAtom } from "../../state/messages/readModel";
import { currentPubkeyAtom } from "../../state/session/session";
import { groupMessagesRepositoryAtom } from "../../state/session/store";
import { displayPrefsAtom } from "../../state/shell/displayPrefs";
import {
  createContactNameFormatter,
  isDeletedContact,
} from "../../utils/contactName";
import { localizedErrorKey } from "../../utils/localizedError";
import { normalizeNpubIdentifier } from "../../utils/nostrNpub";
import { nowSeconds } from "../../utils/time";
import { getUnknownErrorMessage } from "../../utils/unknown";
import { makeLocalId } from "../../utils/validation";

export type {
  GroupConversation,
  GroupText,
} from "../../lib/groupConversations";

export interface GroupContact {
  id: ContactId;
  pubkey: Pubkey;
  name: string;
  npub: string;
}

const newGroupAtom = Atom.keepAlive(Atom.make<GroupConversation | null>(null));

const groupContactsAtom = Atom.make((get) => {
  const saved = get(contactsAtom);
  const me = get(currentPubkeyAtom);
  const blocked = new Set(get(blockListAtom));
  const byKey = new Map<Pubkey, GroupContact>();
  const unknownNames = get(unknownNamesAtom);
  const { lang } = get(displayPrefsAtom);
  const fallbackName = (npub: string) =>
    unknownNames[npub] || deriveDefaultProfile(npub, lang).name;
  const formatName = createContactNameFormatter(saved);
  for (const contact of saved) {
    if (isDeletedContact(contact)) continue;
    const npub = normalizeNpubIdentifier(contact.npub ?? "");
    const pubkey = npub && decodeNpub(npub);
    if (!pubkey || pubkey === me || blocked.has(pubkey) || byKey.has(pubkey))
      continue;
    byKey.set(pubkey, {
      id: contact.id,
      pubkey,
      npub,
      name: formatName(contact) || fallbackName(npub),
    });
  }
  return {
    me,
    blocked,
    contacts: [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name)),
    /** The chat to open for a participant: their contact's, or theirs as an unknown sender. */
    chatIdOf: (key: Pubkey) => byKey.get(key)?.id ?? buildUnknownContactId(key),
    savedNpubOf: (key: Pubkey) => byKey.get(key)?.npub,
    nameOf: (key: Pubkey) =>
      byKey.get(key)?.name ?? fallbackName(encodeNpub(key)),
  };
});

/** The group conversations with stored messages; undefined until the first read answers. */
export const savedGroupsAtom = Atom.make((get) => {
  const rows = get(groupMessageRowsAtom);
  const me = get(currentPubkeyAtom);
  return rows && me
    ? groupConversations(rows, me, new Set(get(blockListAtom)))
    : undefined;
});

export function useGroupConversations() {
  const people = useAtomValue(groupContactsAtom);
  const saved = useAtomValue(savedGroupsAtom);
  const [pending, setPending] = useAtom(newGroupAtom);
  const groups = useMemo(
    () =>
      saved && pending && !saved.some((g) => g.id === pending.id)
        ? [...saved, pending]
        : saved,
    [saved, pending],
  );
  const start = (recipients: readonly Pubkey[], subject: string) => {
    if (!people.me) throw new Error("Missing identity");
    const id = groupId([...recipients, people.me]);
    setPending({
      id,
      recipients: [...recipients].sort(),
      subject: subject.trim() || null,
      messages: [],
    });
    reportAppLog({
      tag: "groupConversations.started",
      summary: "Chose group recipients",
      payload: { recipients: recipients.length },
    });
    return id;
  };
  return { ...people, groups, start };
}

interface SendError {
  /** The copy that explains it; `{names}` stands for the `failed` peers. */
  problem: I18nKey;
  failed: readonly Pubkey[];
  retry?: GroupSendDraft;
  /** The staged file `retry` carries. */
  file?: unknown;
}

type GroupContext =
  | { kind: "reply"; message: GroupText }
  | { kind: "edit"; message: GroupText; draft: string };

// Kept by group id, so leaving a group neither drops a failed send nor allows a second one beside the send under way.
const makeDeliveryAtoms = () => ({
  busy: Atom.family(() => Atom.keepAlive(Atom.make(false))),
  error: Atom.family(() => Atom.keepAlive(Atom.make<SendError | null>(null))),
});
// A rename and a message can both be awaiting a retry.
const messageDelivery = makeDeliveryAtoms();
const renameDelivery = makeDeliveryAtoms();
const groupContextAtom = Atom.family(() =>
  Atom.keepAlive(Atom.make<GroupContext | null>(null)),
);

function useGroupDelivery(
  group: GroupConversation,
  atoms: ReturnType<typeof makeDeliveryAtoms>,
) {
  const record = useRecordPublications();
  const { sendGroupMessage } = useLinkstrCommands();
  const me = useAtomValue(currentPubkeyAtom);
  const blocked = useAtomValue(blockListAtom);
  const repository = useAtomSuspense(groupMessagesRepositoryAtom).value;
  const registry = useContext(RegistryContext);
  const [error, setError] = useAtom(atoms.error(group.id));
  const [busy, setBusy] = useAtom(atoms.busy(group.id));

  const delivery = (after = 0) => ({
    recipients: group.recipients,
    clientId: ClientId.make(makeLocalId()),
    sentAt: UnixSeconds.make(Math.max(nowSeconds(), after + 1)),
  });

  const run = async (send: () => Promise<boolean>) => {
    if (
      registry.get(atoms.busy(group.id)) ||
      !me ||
      group.recipients.some((key) => blocked.includes(key))
    )
      return false;
    setBusy(true);
    setError((current) =>
      current?.problem === "groupStorage" ? null : current,
    );
    try {
      return await send();
    } finally {
      setBusy(false);
    }
  };

  const deliver = async (message: GroupSendDraft, file?: unknown) => {
    if (!me) return false;
    const result = await sendGroupMessage(message);
    if (Exit.isFailure(result)) {
      const failure = Option.getOrNull(Cause.findErrorOption(result.cause));
      reportAppLog({
        tag: "groupConversations.delivery",
        summary: "Group send failed before publication",
        links: { client: message.clientId },
        payload: { reason: failure?._tag, retry: !!message.retryOnly },
      });
      setError({ problem: "groupFailed", failed: [], retry: message, file });
      return false;
    }
    const { rumorId, missingRelays, failed } = result.value;
    reportAppLog({
      tag: "groupConversations.delivery",
      summary: "Group message delivery",
      links: { rumor: rumorId, client: message.clientId },
      payload: { missingRelays, failed, retry: !!message.retryOnly },
    });
    if (!("action" in message) || message.action.kind === "reaction")
      record(groupPublications(result.value, me));
    if (missingRelays.length) {
      setError({
        problem: "groupMissingRelays",
        failed: missingRelays,
        retry: message,
        file,
      });
      return false;
    }
    if (failed.length) {
      setError({
        problem:
          failed.length === group.recipients.length + 1
            ? "groupFailed"
            : "groupPartial",
        failed,
        retry:
          "action" in message
            ? new GroupActionDraft({ ...message, retryOnly: failed })
            : "image" in message
              ? new GroupImageDraft({ ...message, retryOnly: failed })
              : new GroupMessageDraft({ ...message, retryOnly: failed }),
        file,
      });
      return false;
    }
    const written = await storeGroupMessage(
      repository,
      new GroupMessageReceived({
        messageId: rumorId,
        from: me,
        ...("action" in message
          ? { action: message.action, text: "", subject: null }
          : {
              text: "content" in message ? message.content : "",
              image: "image" in message ? message.image : undefined,
              subject: message.subject ?? null,
              replyTo: message.replyTo,
              root: message.root,
            }),
        members: [...message.recipients, me].sort(),
        sentAt: message.sentAt,
      }),
    );
    // A message this device could not save stays reported while the rest of the send succeeds.
    setError((current) =>
      !written.ok
        ? { problem: "groupStorage", failed: [] }
        : current?.problem === "groupStorage"
          ? current
          : null,
    );
    return true;
  };
  const publish = (message: GroupSendDraft) => run(() => deliver(message));
  return {
    me,
    busy,
    error,
    setError,
    delivery,
    publish,
    run,
    deliver,
  };
}

export function useGroupRename(group: GroupConversation) {
  const { busy, error, setError, delivery, publish } = useGroupDelivery(
    group,
    renameDelivery,
  );
  const pending =
    error?.retry instanceof GroupMessageDraft ? error.retry : null;
  const rename = async (name: string, announcement: string) => {
    const subject = name.trim();
    const retry = pending?.subject === subject ? pending : null;
    if (!subject || (!retry && subject === group.subject)) return false;
    if (isGroupPayment(subject)) {
      setError({ problem: "groupToken", failed: [] });
      return false;
    }
    const renamed = await publish(
      retry ??
        new GroupMessageDraft({
          ...delivery(group.messages[0]?.sentAt),
          content: MessageText.make(announcement),
          subject,
        }),
    );
    if (renamed)
      reportAppLog({
        tag: "groupConversations.renamed",
        summary: "Renamed a group conversation",
        payload: { length: subject.length },
      });
    return renamed;
  };

  return {
    rename,
    busy,
    error,
    retryName: pending?.subject,
    clearError: () => setError(null),
  };
}

export function useGroupComposer<F>(
  group: GroupConversation,
  attachments: {
    files: readonly F[];
    upload: (file: F) => Promise<PrivateImage>;
    remove: (file: F) => void;
  },
  /** The listing the next message carries; sending it clears it. */
  listing: {
    attached: SharedListing | null;
    clear: () => void;
  },
) {
  const { me, busy, error, setError, delivery, publish, run, deliver } =
    useGroupDelivery(group, messageDelivery);
  const [text, setText] = useChatDraft(group.id);
  const [context, setContext] = useAtom(groupContextAtom(group.id));
  const target =
    context &&
    group.messages.find(
      (m) => m.messageId === context.message.messageId && !m.deleted,
    );
  const draft = context?.kind === "edit" ? context.draft : text;
  const setDraft = (value: string) => {
    // While a send runs, its warnings outlive typing the next draft.
    if (!busy && !error?.retry) setError(null);
    if (context?.kind === "edit") setContext({ ...context, draft: value });
    else setText(value);
  };

  const select = (kind: "reply" | "edit", message: GroupText) => {
    if (
      busy ||
      message.deleted ||
      (kind === "edit" && (message.from !== me || message.image))
    )
      return;
    setError(null);
    setContext(
      kind === "edit"
        ? { kind, message, draft: message.text }
        : { kind, message },
    );
  };
  const cancel = () => {
    if (busy) return;
    setContext(null);
    if (!error?.retry) setError(null);
  };

  const retry = error?.retry;
  const editing = context?.kind === "edit";
  const files = editing ? [] : attachments.files;
  const shared = editing ? null : listing.attached;
  const send = () =>
    run(async () => {
      const note = draft.trim();
      if ((!note && !shared && !files.length) || (context && !target))
        return false;
      const subject = group.messages.length === 0 ? group.subject : null;
      if (isGroupPayment(note) || (subject && isGroupPayment(subject))) {
        setError({ ...error, problem: "groupToken", failed: [] });
        return false;
      }
      if (!editing) setText("");
      setContext(null);
      const refs = {
        subject: subject ?? undefined,
        replyTo: target?.messageId,
        root: target?.root ?? target?.messageId,
      };
      const restoreDraft = () => {
        setContext(context);
        if (draft)
          setText((current) => (current ? draft + "\n" + current : draft));
      };
      let after = 0;
      for (const file of files) {
        let message: GroupImageDraft;
        try {
          message =
            retry instanceof GroupImageDraft && file === error?.file
              ? retry
              : new GroupImageDraft({
                  ...refs,
                  image: await attachments.upload(file),
                  ...delivery(after),
                });
        } catch (error) {
          reportAppLog({
            tag: "groupConversations.delivery",
            summary: "Group attachment upload failed",
            payload: {
              reason: "upload",
              detail: getUnknownErrorMessage(error, "unknown"),
            },
          });
          setError({
            problem: localizedErrorKey(error, "chatAttachmentUploadFailed"),
            failed: [],
          });
          restoreDraft();
          return false;
        }
        if (!(await deliver(message, file))) {
          restoreDraft();
          return false;
        }
        after = message.sentAt;
        attachments.remove(file);
      }
      if (!note && !shared) return true;
      const content = shared ? sharedListingMessageText(shared, note) : note;
      if (editing && target) {
        await deliver(
          new GroupActionDraft({
            ...delivery(target.lastActionAt),
            action: {
              kind: "edit",
              target: target.messageId,
              text: MessageText.make(content),
            },
          }),
        );
        return false;
      }
      // A failed send keeps the listing in the message its retry publishes.
      if (shared) listing.clear();
      const message = new GroupMessageDraft({
        ...refs,
        ...delivery(after),
        content: MessageText.make(content),
      });
      if (shared)
        reportAppLog({
          tag: "listings.sharedSent",
          summary: `Shared listing sending to a group: ${shared.listing.side}`,
          links: { client: message.clientId, pubkey: shared.author },
          payload: {
            hasImage: shared.listing.image !== undefined,
            hasNote: note !== "",
            listingId: shared.listing.id,
            recipients: group.recipients.length,
          },
        });
      return deliver(message);
    });

  const react = (message: GroupText, emoji: string) => {
    if (message.deleted) return;
    const toggle = message.reactions.some(
      (chip) => chip.reactedByMe && chip.emoji === emoji,
    );
    void publish(
      new GroupActionDraft({
        ...delivery(message.lastActionAt),
        targetKind: message.image ? "image" : "text",
        action:
          toggle && message.myReactionId
            ? { kind: "retract", target: message.myReactionId }
            : {
                kind: "reaction",
                target: message.messageId,
                emoji: Emoji.make(emoji),
              },
      }),
    );
  };

  const deleteMessage = (message: GroupText) => {
    if (message.from !== me || message.deleted) return;
    void publish(
      new GroupActionDraft({
        ...delivery(),
        targetKind: message.image ? "image" : "text",
        action: { kind: "delete", target: message.messageId },
      }),
    );
  };

  return {
    select,
    cancel,
    context,
    target,
    react,
    deleteMessage,
    retryAction:
      retry && !("image" in retry) ? () => void publish(retry) : null,
    retryingFile: retry instanceof GroupImageDraft,
    retryText:
      retry instanceof GroupMessageDraft
        ? retry.content
        : retry instanceof GroupActionDraft && retry.action.kind === "edit"
          ? retry.action.text
          : null,
    clearError: () => setError(null),
    removeFile: (file: F) => {
      if (error?.file === file) setError(null);
      attachments.remove(file);
    },
    files,
    draft,
    setDraft,
    send,
    busy,
    problem: error?.problem ?? null,
    failed: error?.failed ?? [],
  };
}
