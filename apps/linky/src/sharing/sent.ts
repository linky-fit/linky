import { MessagePublications } from "@linky-fit/linky-core/lib/messagePublications";
import { ClientId, Pubkey, RumorId, UnixSeconds } from "@linky-fit/linkstr";
import { Schema } from "effect";

export const ShareTarget = Schema.Union([Pubkey, Schema.Array(Pubkey)]);

export const SentShare = Schema.fromJsonString(
  Schema.Struct({
    owner: Pubkey,
    to: ShareTarget,
    content: Schema.String,
    clientId: ClientId,
    rumorId: RumorId,
    sentAt: UnixSeconds,
    publications: Schema.optional(MessagePublications),
  }),
);
