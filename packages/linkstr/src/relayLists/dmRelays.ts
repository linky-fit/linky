import { Schema } from "effect";
import { RelayUrl } from "../domain/primitives";
import type { SignedPlainEvent } from "../internal/nostrEvent";

export const DM_RELAY_LIST_KIND = 10050;
const isRelayUrl = Schema.is(RelayUrl);

export const decodeDmRelays = (event: SignedPlainEvent): Array<RelayUrl> =>
  event.tags.flatMap((tag) =>
    tag[0] === "relay" && tag[1] !== undefined && isRelayUrl(tag[1])
      ? [tag[1]]
      : [],
  );
