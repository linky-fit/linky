import { Effect } from "effect";
import { NoReadRelaysConfigured } from "../domain/errors";
import { RumorId, type Pubkey } from "../domain/primitives";
import { rumorWithHash } from "../internal/nostrEvent";
import { fetchPlainEvents } from "../internal/plainFetch";
import { sendToRecipient, type WrapSendContext } from "../internal/wrapSend";
import { decodeDmRelays, DM_RELAY_LIST_KIND } from "../relayLists/dmRelays";
import { REACTION_KIND, RETRACTION_KIND } from "../reactions/codec";
import { CHAT_TEXT_KIND, CHAT_DELETION_KIND, replyTags } from "./codec";
import {
  GroupMessageReceipt,
  InvalidGroupRecipients,
  type GroupMessageDraft,
  type GroupActionDraft,
} from "./domain";

const inboxFor = (context: WrapSendContext, recipient: Pubkey) =>
  Effect.gen(function* () {
    const { readRelays } = context.relayPolicy;
    if (readRelays.length === 0) return yield* new NoReadRelaysConfigured();
    const events = yield* fetchPlainEvents(
      context.transport,
      readRelays,
      { kinds: [DM_RELAY_LIST_KIND], authors: [recipient], limit: 1 },
      { perRelayTimeout: "8 seconds" },
    );
    const [list] = events
      .filter(
        (event) =>
          event.pubkey === recipient && event.kind === DM_RELAY_LIST_KIND,
      )
      .sort((a, b) => b.created_at - a.created_at || a.id.localeCompare(b.id));
    const relays = list
      ? decodeDmRelays(list).filter(
          (relay) =>
            new URL(relay).protocol === "wss:" || readRelays.includes(relay),
        )
      : [];
    return { recipient, writeRelays: [...new Set(relays)].slice(0, 3) };
  });

const groupBody = (draft: GroupMessageDraft | GroupActionDraft) => {
  if ("content" in draft)
    return {
      kind: CHAT_TEXT_KIND,
      content: draft.content,
      tags: [
        ...(draft.subject === undefined ? [] : [["subject", draft.subject]]),
        ...replyTags(draft.replyTo, draft.root),
      ],
    };
  const { action } = draft;
  const target = ["e", action.target];
  const textKind = ["k", String(CHAT_TEXT_KIND)];
  switch (action.kind) {
    case "edit":
      return {
        kind: CHAT_TEXT_KIND,
        content: action.text,
        tags: [["edited_from", action.target]],
      };
    case "reaction":
      return {
        kind: REACTION_KIND,
        content: action.emoji,
        tags: [target, textKind],
      };
    case "retract":
      return { kind: RETRACTION_KIND, content: "", tags: [target] };
    case "delete":
      return {
        kind: CHAT_DELETION_KIND,
        content: "",
        tags: [target, textKind],
      };
  }
};

export const sendGroupMessage = (
  context: WrapSendContext,
  draft: GroupMessageDraft | GroupActionDraft,
) =>
  Effect.gen(function* () {
    const author = context.identity.pubkey;
    const { recipients, clientId, sentAt, retryOnly } = draft;
    const targets = [...recipients, author].filter(
      (member) => retryOnly === undefined || retryOnly.includes(member),
    );
    if (recipients.includes(author) || targets.length === 0)
      return yield* new InvalidGroupRecipients();
    const body = groupBody(draft);
    const rumor = rumorWithHash({
      pubkey: author,
      kind: body.kind,
      created_at: sentAt,
      content: body.content,
      tags: [
        ...[...recipients].sort().map((recipient) => ["p", recipient]),
        ["client", clientId],
        ...body.tags,
      ],
    });
    const rumorId = RumorId.make(rumor.id);
    // Keep the membership list out of any one public relay query.
    const inboxes = yield* Effect.forEach(
      targets,
      (member) => inboxFor(context, member),
      { concurrency: "unbounded" },
    );
    const missingRelays = inboxes
      .filter(({ writeRelays }) => writeRelays.length === 0)
      .map(({ recipient }) => recipient);
    if (missingRelays.length > 0) {
      return new GroupMessageReceipt({
        rumorId,
        missingRelays,
        failed: targets,
      });
    }
    const failed = yield* Effect.filter(
      inboxes,
      ({ recipient, writeRelays }) =>
        sendToRecipient(
          { ...context, relayPolicy: { ...context.relayPolicy, writeRelays } },
          "chat.sendGroupMessage",
          { recipient, clientId },
          { recipient, rumor, clientId, sentAt, receipt: () => undefined },
        ).pipe(Effect.isFailure),
      { concurrency: "unbounded" },
    );
    return new GroupMessageReceipt({
      rumorId,
      missingRelays,
      failed: failed.map(({ recipient }) => recipient),
    });
  });
