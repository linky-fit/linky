import { Effect } from "effect";

import { RumorId, type Pubkey } from "../domain/primitives";
import { rumorWithHash } from "../internal/nostrEvent";
import { fetchPeerPreferences } from "../relayLists/peer";
import { sendToRecipient, type WrapSendContext } from "../internal/wrapSend";

import { REACTION_KIND, RETRACTION_KIND } from "../reactions/codec";
import {
  CHAT_TEXT_KIND,
  CHAT_DELETION_KIND,
  CHAT_IMAGE_KIND,
  imageTags,
  replyTags,
} from "./codec";
import {
  GroupMessageReceipt,
  InvalidGroupRecipients,
  type GroupSendDraft,
} from "./domain";

const inboxFor = (context: WrapSendContext, recipient: Pubkey) =>
  recipient === context.identity.pubkey && context.relayPolicy.dmRelays
    ? Effect.succeed({ recipient, writeRelays: context.relayPolicy.dmRelays })
    : Effect.map(fetchPeerPreferences(context, recipient), ({ dmRelays }) => ({
        recipient,
        writeRelays: dmRelays,
      }));

const groupBody = (draft: GroupSendDraft) => {
  if (!("action" in draft))
    return {
      kind: "image" in draft ? CHAT_IMAGE_KIND : CHAT_TEXT_KIND,
      content: "image" in draft ? draft.image.url : draft.content,
      tags: [
        ...("image" in draft ? imageTags(draft.image) : []),
        ...(draft.subject === undefined ? [] : [["subject", draft.subject]]),
        ...replyTags(draft.replyTo, draft.root),
      ],
    };
  const { action } = draft;
  const target = ["e", action.target];
  const targetKind = [
    "k",
    String(draft.targetKind === "image" ? CHAT_IMAGE_KIND : CHAT_TEXT_KIND),
  ];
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
        tags: [target, targetKind],
      };
    case "retract":
      return { kind: RETRACTION_KIND, content: "", tags: [target] };
    case "delete":
      return {
        kind: CHAT_DELETION_KIND,
        content: "",
        tags: [target, targetKind],
      };
  }
};

export const sendGroupMessage = (
  context: WrapSendContext,
  draft: GroupSendDraft,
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
      { concurrency: 4 },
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
    const copies = yield* Effect.forEach(
      inboxes,
      ({ recipient, writeRelays }) =>
        sendToRecipient(
          {
            ...context,
            relayPolicy: {
              ...context.relayPolicy,
              dmRelays: undefined,
              writeRelays,
            },
          },
          "chat.sendGroupMessage",
          { recipient, clientId },
          {
            recipient,
            rumor,
            clientId,
            sentAt,
            receipt: ({ recipientCopy }) => recipientCopy,
          },
        ).pipe(
          Effect.catchTag("WrapNotDelivered", ({ recipientCopy }) =>
            Effect.succeed(recipientCopy),
          ),
          Effect.map((delivery) => ({ recipient, delivery })),
        ),
      { concurrency: 4 },
    );
    return new GroupMessageReceipt({
      rumorId,
      missingRelays,
      copies,
      failed: copies
        .filter(({ delivery }) => !delivery.accepted)
        .map(({ recipient }) => recipient),
    });
  });
