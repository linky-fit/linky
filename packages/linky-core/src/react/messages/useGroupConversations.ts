import {
  ClientId,
  decodeNpub,
  encodeNpub,
  Emoji,
  GroupActionDraft,
  GroupMessageDraft,
  GroupMessageReceived,
  MessageText,
  UnixSeconds,
  type Pubkey,
} from "@linky-fit/linkstr";
import {
  useAtom,
  useAtomSuspense,
  useAtomValue,
  useLinkstrCommands,
} from "@linky-fit/linkstr-react";
import { Cause, Exit, Option } from "effect";
import { Atom } from "effect/reactivity";
import { useMemo, useRef, useState } from "react";
import { reportAppLog } from "../../inspector/appLog";
import { buildUnknownContactId } from "../../lib/contactIdentity";
import {
  groupConversations,
  groupId,
  isGroupPayment,
  storeGroupMessage,
  type GroupConversation,
  type GroupText,
} from "../../lib/groupConversations";
import { blockListAtom } from "../../state/contacts/blockList";
import { contactsAtom } from "../../state/contacts/readModel";
import { groupMessageRowsAtom } from "../../state/messages/readModel";
import { currentPubkeyAtom } from "../../state/session/session";
import { groupMessagesRepositoryAtom } from "../../state/session/store";
import {
  createContactNameFormatter,
  isDeletedContact,
} from "../../utils/contactName";
import { formatShortNpub } from "../../utils/formatting";
import { normalizeNpubIdentifier } from "../../utils/nostrNpub";
import { nowSeconds } from "../../utils/time";
import { makeLocalId } from "../../utils/validation";

export type {
  GroupConversation,
  GroupText,
} from "../../lib/groupConversations";

export interface GroupContact {
  pubkey: Pubkey;
  name: string;
  npub: string;
}

interface SavedGroupContact extends GroupContact {
  id: string;
}

const newGroupAtom = Atom.keepAlive(Atom.make<GroupConversation | null>(null));

const groupContactsAtom = Atom.make((get) => {
  const saved = get(contactsAtom);
  const me = get(currentPubkeyAtom);
  const blocked = new Set(get(blockListAtom));
  const byKey = new Map<Pubkey, SavedGroupContact>();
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
      name: formatName(contact) || formatShortNpub(npub),
    });
  }
  return {
    me,
    blocked,
    contacts: [...byKey.values()]
      .map(({ pubkey, npub, name }): GroupContact => ({ pubkey, npub, name }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    /** The chat to open for a participant: their contact's, or theirs as an unknown sender. */
    chatIdOf: (key: Pubkey) => byKey.get(key)?.id ?? buildUnknownContactId(key),
    savedNpubOf: (key: Pubkey) => byKey.get(key)?.npub,
    nameOf: (key: Pubkey) =>
      byKey.get(key)?.name ?? formatShortNpub(encodeNpub(key)),
  };
});

const savedGroupsAtom = Atom.make((get) => {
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

type GroupSend = GroupMessageDraft | GroupActionDraft;
type Problem = "token" | "failed" | "missingRelays" | "partial" | "storage";
interface SendError {
  problem: Problem;
  failed: readonly Pubkey[];
  retry?: GroupSend;
}

export function useGroupComposer(group: GroupConversation) {
  const { sendGroupMessage } = useLinkstrCommands();
  const me = useAtomValue(currentPubkeyAtom);
  const blocked = useAtomValue(blockListAtom);
  const repository = useAtomSuspense(groupMessagesRepositoryAtom).value;
  const [text, setText] = useState("");
  const [context, setContext] = useState<
    | { kind: "reply"; message: GroupText }
    | { kind: "edit"; message: GroupText; draft: string }
    | null
  >(null);
  const target =
    context &&
    group.messages.find(
      (m) => m.messageId === context.message.messageId && !m.deleted,
    );
  const draft = context?.kind === "edit" ? context.draft : text;
  const [error, setError] = useState<SendError | null>(null);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);

  const setDraft = (value: string) => {
    if (sending.current) return;
    setError(null);
    if (context?.kind === "edit") setContext({ ...context, draft: value });
    else setText(value);
  };

  const select = (kind: "reply" | "edit", message: GroupText) => {
    if (
      sending.current ||
      message.deleted ||
      (kind === "edit" && message.from !== me)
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
    if (sending.current) return;
    setContext(null);
    setError(null);
  };

  const delivery = (after = 0) => ({
    recipients: group.recipients,
    clientId: ClientId.make(makeLocalId()),
    sentAt: UnixSeconds.make(Math.max(nowSeconds(), after + 1)),
  });

  const publish = async (message: GroupSend) => {
    if (
      sending.current ||
      !me ||
      group.recipients.some((key) => blocked.includes(key))
    )
      return false;
    sending.current = true;
    setBusy(true);
    try {
      const result = await sendGroupMessage(message);
      if (Exit.isFailure(result)) {
        const failure = Option.getOrNull(Cause.findErrorOption(result.cause));
        reportAppLog({
          tag: "groupConversations.delivery",
          summary: "Group send failed before publication",
          links: { client: message.clientId },
          payload: { reason: failure?._tag, retry: !!message.retryOnly },
        });
        setError({ problem: "failed", failed: [], retry: message });
        return false;
      }
      const { rumorId, missingRelays, failed } = result.value;
      reportAppLog({
        tag: "groupConversations.delivery",
        summary: "Group message delivery",
        links: { rumor: rumorId, client: message.clientId },
        payload: { missingRelays, failed, retry: !!message.retryOnly },
      });
      if (missingRelays.length) {
        setError({
          problem: "missingRelays",
          failed: missingRelays,
          retry: message,
        });
        return false;
      }
      if (failed.length) {
        setError({
          problem:
            failed.length === group.recipients.length + 1
              ? "failed"
              : "partial",
          failed,
          retry:
            "action" in message
              ? new GroupActionDraft({ ...message, retryOnly: failed })
              : new GroupMessageDraft({ ...message, retryOnly: failed }),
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
                text: message.content,
                subject: message.subject ?? null,
                replyTo: message.replyTo,
                root: message.root,
              }),
          members: [...message.recipients, me].sort(),
          sentAt: message.sentAt,
        }),
      );
      setError(written.ok ? null : { problem: "storage", failed: [] });
      return true;
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };
  const retry = error?.retry;
  const retryAction =
    retry && "action" in retry && retry.action.kind !== "edit" ? retry : null;
  const send = async () => {
    const content = draft.trim();
    if (!content || (context && !target)) return false;
    const subject = group.messages.length === 0 ? group.subject : null;
    if (isGroupPayment(content) || (subject && isGroupPayment(subject))) {
      setError({ problem: "token", failed: [] });
      return false;
    }
    const editing = context?.kind === "edit";
    const message =
      (retryAction ? undefined : retry) ??
      (editing && target
        ? new GroupActionDraft({
            ...delivery(target.lastActionAt),
            action: {
              kind: "edit",
              target: target.messageId,
              text: MessageText.make(content),
            },
          })
        : new GroupMessageDraft({
            ...delivery(),
            content: MessageText.make(content),
            ...(subject ? { subject } : {}),
            ...(target
              ? {
                  replyTo: target.messageId,
                  root: target.root ?? target.messageId,
                }
              : {}),
          }));
    if (!(await publish(message))) return false;
    if (!editing) setText("");
    setContext(null);
    return !editing;
  };

  const react = (message: GroupText, emoji: string) => {
    if (message.deleted) return;
    const toggle = message.reactions.some(
      (chip) => chip.reactedByMe && chip.emoji === emoji,
    );
    void publish(
      new GroupActionDraft({
        ...delivery(message.lastActionAt),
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

  /** Gives the group a new name for everyone, as the subject of a message whose text announces it to clients that ignore subjects. */
  const rename = async (name: string, announcement: string) => {
    const subject = name.trim();
    if (!subject || subject === group.subject) return false;
    if (isGroupPayment(subject)) {
      setError({ problem: "token", failed: [] });
      return false;
    }
    const renamed = await publish(
      new GroupMessageDraft({
        ...delivery(),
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

  const deleteMessage = (message: GroupText) => {
    if (message.from !== me || message.deleted) return;
    void publish(
      new GroupActionDraft({
        ...delivery(),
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
    rename,
    deleteMessage,
    retryAction: retryAction ? () => void publish(retryAction) : null,
    draft,
    setDraft,
    send,
    busy,
    problem: error?.problem ?? null,
    failed: error?.failed ?? [],
  };
}
