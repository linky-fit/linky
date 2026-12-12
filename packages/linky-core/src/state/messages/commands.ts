import type { Pubkey } from "@linky-fit/linkstr";
import * as S from "@linky-fit/linksync";
import { Effect } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { readUnknownContactIdPubkey } from "../../lib/contactIdentity";
import * as IDM from "../../lib/identityChangeMessage";
import * as MR from "../../lib/messageRows";
import { trimString as tr } from "../../utils/validation";
import { logApp } from "../platform";
import { sessionAtom, sessionSecrets } from "../session/session";
import {
  contactsRepositoryAtom,
  conversationsRepositoryAtom,
  SessionSignedOut,
  unknownSendersRepositoryAtom,
} from "../session/store";
export interface MessagesCommands {
  readonly reassignContactMessages: (
    fromContactId: string,
    toContactId: string,
  ) => Promise<number>;
  readonly appendIdentityChangeNotices: (change: {
    readonly changedAtSec: number;
    readonly identitySource: IDM.IdentityChangeMessageSource;
  }) => Promise<void>;
}
const parseCid = (v: string) => {
  const r = S.ContactId.fromUnknown(v);
  return r.ok ? r.value : null;
};
const warnWrite = <A, E>(what: string, eff: Effect.Effect<A, E>) =>
  eff.pipe(
    Effect.asVoid,
    Effect.catch((e) =>
      Effect.sync(() =>
        console.warn(`[linky][messages] ${what} write failed`, e),
      ),
    ),
  );
const makeMessagesCommands = (
  contacts: S.ContactsRepository,
  convs: S.ConversationsRepository,
  unks: S.UnknownSendersRepository,
): MessagesCommands => {
  const moveUnknown = (pubkey: Pubkey, target: S.ContactId) =>
    unks.moveToContact(pubkey, target).pipe(
      Effect.tap((moved) =>
        Effect.sync(() => {
          if (moved > 0)
            logApp(
              "unknownSenders.movedToContact",
              `Moved ${moved} messages of an unknown sender to their contact`,
              { moved },
              {
                pubkey,
                contact: target,
                conversation: S.directConversationIdFor(target),
              },
            );
        }),
      ),
      Effect.catch((e) =>
        Effect.sync(
          () => (
            console.warn(
              "[linky][messages] unknown sender move write failed",
              e,
            ),
            0
          ),
        ),
      ),
    );
  const moveContact = (from: string, target: S.ContactId) =>
    Effect.gen(function* () {
      const fromId = parseCid(from);
      const [rows, cs] = yield* Effect.all([convs.messages.all, convs.all]);
      const byConv = MR.contactIdByConversationId(
        cs,
        fromId ? [{ id: fromId }] : [],
      );
      const moving = rows.filter(
        (r) =>
          r.conversationId !== null && byConv.get(r.conversationId) === from,
      );
      if (moving.length === 0) return 0;
      const cid = S.directConversationIdFor(target);
      yield* warnWrite("message move", convs.ensureDirect(target));
      for (const r of moving)
        yield* warnWrite(
          "message move",
          convs.messages.update(r.id, { conversationId: cid }),
        );
      return moving.length;
    });
  let moves: Promise<void> = Promise.resolve();
  return {
    reassignContactMessages: (fromId, toId) => {
      const from = tr(fromId);
      const target = parseCid(tr(toId));
      if (!from || !target || from === target) return Promise.resolve(0);
      const pk = readUnknownContactIdPubkey(from);
      const mv = moves.then(() =>
        Effect.runPromise(
          pk ? moveUnknown(pk, target) : moveContact(from, target),
        ),
      );
      moves = mv.then(
        () => {},
        () => {},
      );
      return mv;
    },
    appendIdentityChangeNotices: ({ changedAtSec, identitySource: source }) => {
      if (!Number.isFinite(changedAtSec) || changedAtSec <= 0)
        return Promise.resolve();
      return Effect.runPromise(
        Effect.gen(function* () {
          const [rows, cs, cRows] = yield* Effect.all([
            convs.messages.all,
            convs.all,
            contacts.all,
          ]);
          const byConv = MR.contactIdByConversationId(cs, cRows);
          const wraps = new Set<string>();
          const cids = new Set<string>();
          for (const r of rows) {
            wraps.add(tr(r.wrapId));
            const m = MR.toLocalNostrMessage(
              r,
              r.conversationId === null
                ? undefined
                : byConv.get(r.conversationId),
            );
            if (m && !IDM.isIdentityChangeMessageContent(m.content))
              cids.add(m.contactId);
          }
          const content = IDM.buildIdentityChangeMessageContent({
            changedAtSec,
            source,
          });
          for (const text of cids) {
            const contactId = parseCid(text);
            if (!contactId) continue;
            const wrapId = IDM.buildIdentityChangeMessageWrapId({
              changedAtSec,
              contactId,
              source,
            });
            if (wraps.has(wrapId)) continue;
            const row = MR.toMessageWriteRow(
              S.createId<"Message">(),
              S.directConversationIdFor(contactId),
              {
                contactId,
                content,
                createdAtSec: Math.trunc(changedAtSec),
                direction: "out",
                localOnly: true,
                pubkey: "",
                rumorId: null,
                wrapId,
              },
              wrapId,
            );
            if (row)
              yield* warnWrite(
                "message",
                Effect.flatMap(convs.ensureDirect(contactId), () =>
                  convs.messages.insertIfAbsent(row),
                ),
              );
          }
        }).pipe(
          Effect.timeout("2 seconds"),
          Effect.catchCause((c) =>
            Effect.sync(() =>
              console.warn(
                "[linky][messages] identity change notices failed",
                c,
              ),
            ),
          ),
        ),
      );
    },
  };
};
export const messagesCommandsAtom = Atom.readable((get) =>
  sessionSecrets(get(sessionAtom)) === null
    ? AsyncResult.fail(new SessionSignedOut())
    : AsyncResult.map(
        AsyncResult.all([
          get(contactsRepositoryAtom),
          get(conversationsRepositoryAtom),
          get(unknownSendersRepositoryAtom),
        ]),
        ([c, cs, u]) => makeMessagesCommands(c, cs, u),
      ),
);
