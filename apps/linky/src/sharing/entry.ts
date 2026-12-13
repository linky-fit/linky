import {
  Chat,
  type ChatMessageReceipt,
  ClientId,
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
import { SentShare } from "./sent";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
import { base64 } from "@scure/base";
import { Effect, Schema } from "effect";
import { decodeImageInBrowser } from "../platform/jpegImage.web";

const Input = Schema.Struct({
  nsec: Schema.String,
  owner: Pubkey,
  to: Pubkey,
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

type Draft = ImageMessageDraft | TextMessageDraft;

/** One share extension session. A retry reuses the upload and rumor id even if the relay lost its acknowledgment. */
export async function prepareShare(
  value: unknown,
  save: (receipt: string) => Promise<void>,
  deliver?: (
    draft: Draft,
  ) => Promise<Pick<ChatMessageReceipt, "rumorId" | "sentAt" | "clientId">>,
) {
  const input = Schema.decodeUnknownSync(Input)(value);
  const identity = identityFromNsec(input.nsec);
  if (!identity || identity.pubkey !== input.owner)
    throw new Error("Identity changed");
  const { secretKey } = identity;
  const relays = input.relays.filter(Schema.is(RelayUrl));
  const inbox = input.dmRelays?.filter(Schema.is(RelayUrl));
  const publish =
    deliver ??
    (async (draft: Draft) => {
      return runLinkstr(
        {
          secretKey,
          dmRelays: inbox?.length ? inbox : relays,
          readRelays: relays,
          writeRelays: relays,
          allowInsecureLocalhost: input.allowInsecureLocalhost,
        },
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
  const fields = () => ({
    to: input.to,
    clientId: ClientId.make(crypto.randomUUID()),
    sentAt: UnixSeconds.make(nowSeconds()),
  });
  const queue: Draft[] = [];
  for (const { data, name, type } of input.files) {
    const file = new File([Uint8Array.from(base64.decode(data))], name, {
      type,
    });
    const image = await upload(file, { privateKey: secretKey });
    queue.push(new ImageMessageDraft({ ...fields(), image }));
  }
  const text = input.text.trim();
  if (text)
    queue.push(
      new TextMessageDraft({ ...fields(), content: MessageText.make(text) }),
    );
  let accepted: string | undefined;
  return async () => {
    while (queue.length) {
      const draft = queue[0];
      if (!accepted) {
        const { rumorId, clientId, sentAt } = await publish(draft);
        accepted = Schema.encodeSync(SentShare)({
          owner: input.owner,
          to: draft.to,
          rumorId,
          clientId,
          sentAt,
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
    pending ??= await prepareShare(input, save);
    await pending();
    return true;
  },
});
