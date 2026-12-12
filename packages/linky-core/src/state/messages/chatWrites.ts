import { isRumorId } from "@linky-fit/linkstr";
import * as S from "@linky-fit/linksync";
import { Effect } from "effect";
import { AsyncResult } from "effect/reactivity";
import { diag, msSince } from "../../diagnostics/diagnosticsLog";
import { diagEffect } from "../../diagnostics/evoluDiagnostics";
import {
  isUnknownContactId,
  readUnknownContactIdPubkey,
} from "../../lib/contactIdentity";
import {
  compareMessagesByTime,
  getLocalNostrMessageClientKey,
} from "../../lib/messageHelpers";
import * as MR from "../../lib/messageRows";
import { buildMessageUpdate } from "../../lib/messageUpdates";
import {
  FOR_NOW,
  NO_WRITE,
  runWrite,
  type WriteOutcome,
} from "../../lib/storeWrite";
import type * as T from "../../types/appTypes";
import { makeLocalId, trimString as tr } from "../../utils/validation";
import { keepRead, logApp } from "../platform";
import { sessionAtom, sessionSecrets } from "../session/session";
import {
  conversationsRepositoryAtom,
  SessionSignedOut,
  unknownSendersRepositoryAtom,
} from "../session/store";
const NOT_APPENDED: T.AppendedRow = { id: "", written: NO_WRITE };
const toText = (v: unknown) => (typeof v === "string" ? v : "");
const msgKeys = (m: T.LocalNostrMessage | T.NewLocalNostrMessage) => {
  const ks: string[] = [];
  const ck = getLocalNostrMessageClientKey(m);
  if (ck) ks.push(`c:${ck}`);
  const w = tr(m.wrapId);
  if (w) ks.push(`w:${w}`);
  const r = tr(m.rumorId);
  if (r) ks.push(`r:${r}`);
  ks.push(
    `b:${tr(m.contactId)}\0${tr(m.direction)}\0${m.createdAtSec}\0${toText(m.content)}`,
  );
  return ks;
};
const insertSorted = (
  list: readonly T.LocalNostrMessage[],
  m: T.LocalNostrMessage,
) => {
  const n = list.length;
  if (n === 0 || compareMessagesByTime(list[n - 1]!, m) <= 0)
    return [...list, m];
  let lo = 0;
  let hi = n;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (compareMessagesByTime(list[mid]!, m) <= 0) lo = mid + 1;
    else hi = mid;
  }
  const next = list.slice();
  next.splice(lo, 0, m);
  return next;
};
export const makeChatWrites = ({
  conversations,
  unknownSenders,
}: Readonly<{
  conversations: S.ConversationsRepository;
  unknownSenders: S.UnknownSendersRepository;
}>) => {
  let writeQueue: Promise<void> = Promise.resolve();
  let queuedWrites = 0;
  const queueWrite = (
    what: string,
    effect: Effect.Effect<void, unknown>,
  ): Promise<WriteOutcome> => {
    const queuedAt = performance.now();
    const queuedBehind = queuedWrites++;
    const outcome = writeQueue.then(async () => {
      const startedAt = performance.now();
      const settled = await runWrite(effect);
      queuedWrites -= 1;
      diag("chatWrite", {
        what,
        ok: settled.ok,
        queuedBehind,
        waitedMs: Math.round(startedAt - queuedAt),
        ms: msSince(startedAt),
      });
      return settled;
    });
    writeQueue = outcome.then((s) => {
      if (!s.ok) console.warn(`[linky][messages] ${what} write failed`, s);
    });
    return outcome;
  };
  let latest: readonly T.LocalNostrMessage[] = [];
  let indexedFor: readonly T.LocalNostrMessage[] | null = null;
  const index = new Map<string, T.LocalNostrMessage>();
  const indexMsg = (m: T.LocalNostrMessage) => {
    for (const k of msgKeys(m)) if (!index.has(k)) index.set(k, m);
  };
  const ensureIndex = () => {
    if (indexedFor === latest) return;
    index.clear();
    for (const m of latest) indexMsg(m);
    indexedFor = latest;
  };
  const pendingInserts = new Map<string, Promise<WriteOutcome>>();
  const listeners = new Set<(contactId: string) => void>();
  const writtenOf = (id: string) => pendingInserts.get(id) ?? NO_WRITE;
  const storeMessage = (
    msg: T.NewLocalNostrMessage,
  ): {
    readonly message: T.LocalNostrMessage;
    readonly written: Promise<WriteOutcome>;
  } | null => {
    const rumor = tr(msg.rumorId);
    const id = isRumorId(rumor)
      ? S.nostrMessageIdFor(rumor)
      : S.createId<"Message">();
    const wrapId = tr(msg.wrapId) || `pending:${makeLocalId()}`;
    if (isUnknownContactId(msg.contactId)) {
      const pubkey = readUnknownContactIdPubkey(msg.contactId);
      const row = pubkey && MR.toUnknownSenderWriteRow(id, pubkey, msg, wrapId);
      if (!pubkey || !row) return null;
      return {
        message: MR.localMessageFrom(msg, id, wrapId),
        written: queueWrite(
          "unknown sender message",
          Effect.flatMap(unknownSenders.insertIfAbsent(row), (stored) =>
            Effect.sync(() => {
              if (stored)
                logApp(
                  "unknownSenders.messageStored",
                  `Stored ${row.direction === "in" ? "a message from" : "a message to"} an unknown sender`,
                  { direction: row.direction, status: row.status ?? null },
                  {
                    message: id,
                    pubkey,
                    ...(row.rumorId ? { rumor: row.rumorId } : {}),
                  },
                );
            }),
          ),
        ),
      };
    }
    const parsed = S.ContactId.fromUnknown(tr(msg.contactId));
    if (!parsed.ok) return null;
    const row = MR.toMessageWriteRow(
      id,
      S.directConversationIdFor(parsed.value),
      msg,
      wrapId,
    );
    if (!row) return null;
    return {
      message: MR.localMessageFrom(msg, id, wrapId),
      written: queueWrite(
        "message",
        Effect.flatMap(
          diagEffect(
            "chatWrite.ensureDirect",
            { message: id },
            conversations.ensureDirect(parsed.value),
          ),
          () =>
            diagEffect(
              "chatWrite.insertIfAbsent",
              { message: id },
              conversations.messages.insertIfAbsent(row),
            ),
        ),
      ),
    };
  };
  const appendLocalNostrMessage: T.AppendLocalNostrMessage = (msg) => {
    const cid = tr(msg.contactId);
    const dir = tr(msg.direction);
    if (!cid || !dir || !toText(msg.content).trim()) return NOT_APPENDED;
    ensureIndex();
    for (const k of msgKeys(msg)) {
      const hit = index.get(k);
      if (hit) {
        const id = tr(hit.id);
        return { id, written: writtenOf(id) };
      }
    }
    const stored = storeMessage(msg);
    if (!stored) return NOT_APPENDED;
    const { id } = stored.message;
    latest = insertSorted(latest, stored.message);
    indexMsg(stored.message);
    indexedFor = latest;
    if (dir === "in")
      pendingInserts.set(
        id,
        stored.written.then((o) => {
          pendingInserts.delete(id);
          if (o.ok) return o;
          latest = latest.filter((m) => m.id !== id);
          return FOR_NOW;
        }),
      );
    for (const fn of listeners) fn(cid);
    return { id, written: stored.written };
  };
  const updateLocalNostrMessage: T.UpdateLocalNostrMessage = (id, updates) => {
    const parsed = S.MessageId.fromUnknown(tr(id));
    if (!parsed.ok) return NO_WRITE;
    const mid = parsed.value;
    return queueWrite(
      "message update",
      Effect.gen(function* () {
        const unk = yield* unknownSenders.byId(mid);
        const repo = unk === null ? conversations.messages : unknownSenders;
        const cur = unk ?? (yield* conversations.messages.byId(mid));
        if (cur === null)
          return yield* new S.RowNotFound({
            scope: "messages",
            table: "message",
            id: mid,
          });
        const payload = buildMessageUpdate(mid, updates, cur);
        if (payload !== null)
          yield* repo.update(mid, MR.toMessagePatch(payload));
      }),
    );
  };
  return {
    appendLocalNostrMessage,
    latestMessages: () => latest,
    onMessageAppended: (fn: (contactId: string) => void) => (
      listeners.add(fn),
      () => void listeners.delete(fn)
    ),
    queueWrite,
    storeMessage,
    syncLatestMessages: (ms: readonly T.LocalNostrMessage[]) => {
      latest = ms;
    },
    updateLocalNostrMessage,
    writtenOf,
  };
};
export type ChatWrites = ReturnType<typeof makeChatWrites>;
export const chatWritesAtom = keepRead((get) =>
  sessionSecrets(get(sessionAtom)) === null
    ? AsyncResult.fail(new SessionSignedOut())
    : AsyncResult.map(
        AsyncResult.all([
          get(conversationsRepositoryAtom),
          get(unknownSendersRepositoryAtom),
        ]),
        ([conversations, unknownSenders]) =>
          makeChatWrites({ conversations, unknownSenders }),
      ),
);
