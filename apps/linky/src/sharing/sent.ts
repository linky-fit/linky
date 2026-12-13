import { ClientId, Pubkey, RumorId, UnixSeconds } from "@linky-fit/linkstr";
import { Schema } from "effect";

export const SentShare = Schema.fromJsonString(
  Schema.Struct({
    owner: Pubkey,
    to: Pubkey,
    content: Schema.String,
    clientId: ClientId,
    rumorId: RumorId,
    sentAt: UnixSeconds,
  }),
);
