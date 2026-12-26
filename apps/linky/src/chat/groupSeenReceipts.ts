import { groupSeenPublications } from "@linky-fit/linky-core/lib/messagePublications";
import { useRecordPublications } from "@linky-fit/linky-core/react/messages/useMessagePublications";
import {
  groupSeenReceipts,
  type AppMessageReceived,
  type Pubkey,
  type RumorId,
} from "@linky-fit/linkstr";
import {
  useAtomSet,
  useAtomValue,
  useLinkstrCommands,
} from "@linky-fit/linkstr-react";
import type {
  GroupConversation,
  GroupText,
} from "@linky-fit/linky-core/lib/groupConversations";
import { SEEN_RECEIPT_RETRY_DELAYS_MS } from "@linky-fit/linky-core/lib/seenReceiptSender";
import { NO_WRITE } from "@linky-fit/linky-core/lib/storeWrite";
import { kvSeededAtom } from "@linky-fit/linky-core/state/platform";
import { seenReceiptsEnabledAtSecAtom } from "@linky-fit/linky-core/state/shell/devicePrefs";
import { saltedDigest } from "@linky-fit/linky-core/utils/saltedDigest";
import { readKvJson, writeKvJson } from "@linky-fit/linky-core/utils/storage";
import { Exit, Option, Schema } from "effect";
import { useCallback, useEffect, useRef, useState } from "react";
import { deviceSaltAtom } from "../navigation/deviceSalt";

const MAX_RECEIPTS = 4096;
const receiptHistory = (key: string) =>
  kvSeededAtom<ReadonlySet<string>>(
    (kv) => new Set(readKvJson(kv, key, Schema.Array(Schema.String), [])),
    (kv, receipts) => writeKvJson(kv, key, [...receipts]),
  );

const receivedAtom = receiptHistory("linky.groupSeen");
const sentAtom = receiptHistory("linky.groupSeenSent");

const receiptKey = (
  salt: string,
  author: Pubkey,
  reader: Pubkey,
  id: RumorId,
) => saltedDigest(author + reader + id, salt);

function useRecordReceipt(receiptsAtom: typeof receivedAtom) {
  const salt = useAtomValue(deviceSaltAtom);
  const set = useAtomSet(receiptsAtom);
  return useCallback(
    (author: Pubkey, reader: Pubkey, ids: readonly RumorId[]) => {
      set((current) => {
        const next = new Set(current);
        for (const id of ids) next.add(receiptKey(salt, author, reader, id));
        if (next.size === current.size) return current;
        return next.size > MAX_RECEIPTS
          ? new Set([...next].slice(-MAX_RECEIPTS))
          : next;
      });
    },
    [salt, set],
  );
}

export function useGroupSeenInbox(me: Pubkey | null) {
  const record = useRecordReceipt(receivedAtom);
  return useCallback(
    (event: AppMessageReceived) => {
      const ids = groupSeenReceipts.decode(event);
      if (me && Option.isSome(ids)) record(me, event.from, ids.value);
      return NO_WRITE;
    },
    [me, record],
  );
}

export function useGroupSeen(
  group: GroupConversation,
  me: Pubkey,
  visible: readonly string[],
  blocked: boolean,
) {
  const { sendAppMessage } = useLinkstrCommands();
  const enabledAt = useAtomValue(seenReceiptsEnabledAtSecAtom);
  const salt = useAtomValue(deviceSaltAtom);
  const received = useAtomValue(receivedAtom);
  const sent = useAtomValue(sentAtom);
  const record = useRecordReceipt(sentAtom);
  const publish = useRecordPublications();
  const sending = useRef(new Set<RumorId>());
  const [retry, setRetry] = useState(0);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (retryTimer.current !== null) clearTimeout(retryTimer.current);
    },
    [],
  );

  useEffect(() => {
    if (blocked || !enabledAt || !visible.length) return;
    const batches = new Map<Pubkey, RumorId[]>();
    for (const {
      messageId,
      from,
      sentAt,
      deleted,
      renamedTo,
    } of group.messages) {
      if (
        from === me ||
        deleted ||
        renamedTo ||
        sentAt <= enabledAt ||
        !visible.includes(messageId) ||
        sending.current.has(messageId) ||
        sent.has(receiptKey(salt, from, me, messageId))
      )
        continue;
      const batch = batches.get(from) ?? [];
      batch.push(messageId);
      batches.set(from, batch);
    }
    for (const [author, ids] of batches) {
      const batch = ids.slice(0, 64);
      for (const id of batch) sending.current.add(id);
      void sendAppMessage(groupSeenReceipts.draft(author, batch)).then(
        (exit) => {
          for (const id of batch) sending.current.delete(id);
          if (Exit.isSuccess(exit)) {
            publish(
              groupSeenPublications(
                me,
                author,
                batch,
                exit.value.recipientCopy,
              ),
            );
            record(author, me, batch);
            setRetry(0);
            return;
          }
          const delay = SEEN_RECEIPT_RETRY_DELAYS_MS[retry];
          if (delay === undefined || retryTimer.current !== null) return;
          retryTimer.current = setTimeout(() => {
            retryTimer.current = null;
            setRetry((n) => n + 1);
          }, delay);
        },
      );
    }
  }, [
    blocked,
    enabledAt,
    group.messages,
    me,
    sent,
    record,
    publish,
    retry,
    salt,
    sendAppMessage,
    visible,
  ]);

  return useCallback(
    (message: GroupText, reader: Pubkey) =>
      message.from === me &&
      !message.deleted &&
      received.has(receiptKey(salt, me, reader, message.messageId)),
    [me, received, salt],
  );
}
