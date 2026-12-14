import { Schema } from "effect";
import { appMessageChannel } from "../appMessages/AppMessages";
import { AppNamespace } from "../appMessages/domain";
import { RumorId } from "../domain/primitives";

/** Only the original author receives these ids. Older clients ignore this namespace. */
export const groupSeenReceipts = appMessageChannel(
  AppNamespace.make("linky.group-seen.v1"),
  Schema.Array(RumorId).check(Schema.isMinLength(1), Schema.isMaxLength(64)),
);
