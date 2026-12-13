import {
  ClientId,
  decodeNpub,
  encodeNpub,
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
import {
  groupConversations,
  groupId,
  isGroupPayment,
  storeGroupMessage,
  type GroupConversation,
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

const newGroupAtom = Atom.keepAlive(Atom.make<GroupConversation | null>(null));

const groupContactsAtom = Atom.make((get) => {
  const saved = get(contactsAtom);
  const me = get(currentPubkeyAtom);
  const blocked = new Set(get(blockListAtom));
  const byKey = new Map<Pubkey, GroupContact>();
  const formatName = createContactNameFormatter(saved);
  for (const contact of saved) {
    if (isDeletedContact(contact)) continue;
    const npub = normalizeNpubIdentifier(contact.npub ?? "");
    const pubkey = npub && decodeNpub(npub);
    if (!pubkey || pubkey === me || blocked.has(pubkey) || byKey.has(pubkey))
      continue;
    byKey.set(pubkey, {
      pubkey,
      npub,
      name: formatName(contact) || formatShortNpub(npub),
    });
  }
  return {
    me,
    blocked,
    contacts: [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name)),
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

type Problem = "token" | "failed" | "missingRelays" | "partial" | "storage";
interface SendError {
  problem: Problem;
  failed: readonly Pubkey[];
  retry?: GroupMessageDraft;
}

export function useGroupComposer(group: GroupConversation) {
  const { sendGroupMessage } = useLinkstrCommands();
  const me = useAtomValue(currentPubkeyAtom);
  const blocked = useAtomValue(blockListAtom);
  const repository = useAtomSuspense(groupMessagesRepositoryAtom).value;
  const [draft, setText] = useState("");
  const [error, setError] = useState<SendError | null>(null);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);

  const setDraft = (value: string) => {
    if (sending.current) return;
    setError(null);
    setText(value);
  };

  const send = async () => {
    const text = draft.trim();
    if (
      sending.current ||
      !me ||
      !text ||
      group.recipients.some((key) => blocked.includes(key))
    )
      return;
    const subject = group.messages.length === 0 ? group.subject : null;
    if (isGroupPayment(text) || (subject && isGroupPayment(subject))) {
      setError({ problem: "token", failed: [] });
      return;
    }
    const message =
      error?.retry ??
      new GroupMessageDraft({
        recipients: group.recipients,
        content: MessageText.make(text),
        clientId: ClientId.make(makeLocalId()),
        sentAt: UnixSeconds.make(nowSeconds()),
        ...(subject ? { subject } : {}),
      });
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
        return;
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
        return;
      }
      if (failed.length) {
        setError({
          problem:
            failed.length === group.recipients.length + 1
              ? "failed"
              : "partial",
          failed,
          retry: new GroupMessageDraft({ ...message, retryOnly: failed }),
        });
        return;
      }
      const written = await storeGroupMessage(
        repository,
        new GroupMessageReceived({
          messageId: rumorId,
          from: me,
          text: message.content,
          members: [...message.recipients, me].sort(),
          subject: message.subject ?? null,
          sentAt: message.sentAt,
        }),
      );
      setError(written.ok ? null : { problem: "storage", failed: [] });
      setText("");
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };
  return {
    draft,
    setDraft,
    send,
    busy,
    problem: error?.problem ?? null,
    failed: error?.failed ?? [],
  };
}
