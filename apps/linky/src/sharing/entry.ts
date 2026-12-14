import {
  directPublication,
  groupPublications,
  type MessagePublications,
} from "@linky-fit/linky-core/lib/messagePublications";
import {
  Chat,
  type ChatMessageReceipt,
  ClientId,
  GroupMessageDraft,
  type GroupMessageReceipt,
  identityFromNsec,
  ImageMessageDraft,
  MessageText,
  Pubkey,
  RelayUrl,
  runLinkstr,
  TextMessageDraft,
  UnixSeconds,
} from "@linky-fit/linkstr";
import { makePrivateFileUpload } from "@linky-fit/linky-core/lib/privateImageUpload";
import { privateImageMessageContent } from "@linky-fit/linky-core/lib/privateImageMessage";
import { isGroupPayment } from "@linky-fit/linky-core/lib/groupConversations";
import { SentShare, ShareTarget } from "./sent";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
import { base64 } from "@scure/base";
import { Effect, Schema } from "effect";
import { decodeImageInBrowser } from "../platform/jpegImage.web";

const Input = Schema.Struct({
  nsec: Schema.String,
  owner: Pubkey,
  to: ShareTarget,
  relays: Schema.Array(Schema.String),
  dmRelays: Schema.optional(Schema.Array(Schema.String)),
  allowInsecureLocalhost: Schema.Boolean,
  blossom: Schema.String,
  proxy: Schema.NullOr(Schema.String),
  text: Schema.String,
  files: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      type: Schema.String,
      data: Schema.String,
    }),
  ),
});

class GroupPayment extends Error {}

type Draft = ImageMessageDraft | TextMessageDraft;

/** One share extension session. A retry reuses the upload and rumor id even if the relay lost its acknowledgment. */
export async function prepareShare(
  value: unknown,
  save: (receipt: string) => Promise<void>,
  deliver?: (
    draft: Draft,
  ) => Promise<
    Pick<
      ChatMessageReceipt,
      "rumorId" | "sentAt" | "clientId" | "recipientCopy"
    >
  >,
  deliverGroup?: (draft: GroupMessageDraft) => Promise<GroupMessageReceipt>,
) {
  const input = Schema.decodeUnknownSync(Input)(value);
  const identity = identityFromNsec(input.nsec);
  if (!identity || identity.pubkey !== input.owner)
    throw new Error("Identity changed");
  const { secretKey } = identity;
  const relays = input.relays.filter(Schema.is(RelayUrl));
  const inbox = input.dmRelays?.filter(Schema.is(RelayUrl));
  const config = {
    secretKey,
    dmRelays: inbox?.length ? inbox : relays,
    readRelays: relays,
    writeRelays: relays,
    allowInsecureLocalhost: input.allowInsecureLocalhost,
  };
  const { to, owner } = input;
  const text = input.text.trim();
  const fields = () => ({
    clientId: ClientId.make(crypto.randomUUID()),
    sentAt: UnixSeconds.make(nowSeconds()),
  });
  if (typeof to !== "string") {
    if (input.files.length || !text || to.includes(owner))
      throw new Error("Invalid group share");
    if (isGroupPayment(text)) throw new GroupPayment();
    let draft = new GroupMessageDraft({
      ...fields(),
      recipients: to,
      content: MessageText.make(text),
    });
    let publications: MessagePublications = {};
    let accepted: string | undefined;
    return async () => {
      if (!accepted) {
        const receipt = await (deliverGroup
          ? deliverGroup(draft)
          : runLinkstr(
              config,
              Effect.flatMap(Chat, (chat) => chat.sendGroupMessage(draft)),
            ));
        const { rumorId, failed } = receipt;
        publications = {
          ...publications,
          ...groupPublications(receipt, owner),
        };
        if (failed.length) {
          draft = new GroupMessageDraft({ ...draft, retryOnly: failed });
          throw new Error("Group delivery unconfirmed");
        }
        accepted = Schema.encodeSync(SentShare)({
          owner,
          to,
          rumorId,
          sentAt: draft.sentAt,
          clientId: draft.clientId,
          content: text,
          ...(Object.keys(publications).length ? { publications } : {}),
        });
      }
      await save(accepted);
    };
  }
  const publish =
    deliver ??
    (async (draft: Draft) => {
      return runLinkstr(
        config,
        Effect.flatMap(Chat, (chat) =>
          draft instanceof ImageMessageDraft
            ? chat.sendImage(draft)
            : chat.sendText(draft),
        ),
      );
    });
  const upload = makePrivateFileUpload<File>({
    decodeImage: decodeImageInBrowser,
    blossom: { url: input.blossom, proxyUrl: () => input.proxy },
  });
  const queue: Draft[] = [];
  for (const { data, name, type } of input.files) {
    const file = new File([Uint8Array.from(base64.decode(data))], name, {
      type,
    });
    const image = await upload(file, { privateKey: secretKey });
    queue.push(new ImageMessageDraft({ ...fields(), to, image }));
  }
  if (text)
    queue.push(
      new TextMessageDraft({
        ...fields(),
        to,
        content: MessageText.make(text),
      }),
    );
  let accepted: string | undefined;
  return async () => {
    while (queue.length) {
      const draft = queue[0];
      if (!accepted) {
        const receipt = await publish(draft);
        const { rumorId, clientId, sentAt } = receipt;
        accepted = Schema.encodeSync(SentShare)({
          owner: input.owner,
          to: draft.to,
          rumorId,
          clientId,
          sentAt,
          publications: directPublication(receipt),
          content:
            draft instanceof ImageMessageDraft
              ? privateImageMessageContent(draft.image)
              : draft.content,
        });
      }
      await save(accepted);
      accepted = undefined;
      queue.shift();
    }
  };
}

let pending: (() => Promise<void>) | undefined;
Object.assign(globalThis, {
  linkyShare: async (
    input: unknown,
    save: (receipt: string) => Promise<void>,
  ) => {
    try {
      pending ??= await prepareShare(input, save);
    } catch (error) {
      if (error instanceof GroupPayment) return "groupToken";
      throw error;
    }
    await pending();
    return true;
  },
});
