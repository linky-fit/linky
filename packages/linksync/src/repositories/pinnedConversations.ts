import type { Pubkey } from "@linky-fit/linkstr";
import { Effect } from "effect";
import type { RowNotFound, ShardDbError } from "../core";
import { pinnedConversationIdFor } from "../model/ids";
import type { LinkyDbSchema } from "../model/schema";
import type { LinkyStore } from "../model/store";
import {
  domainTableRepository,
  type DomainRow,
  type DomainTableRepository,
} from "./domainRepository";

export type PinnedConversationRecord = DomainRow<
  LinkyDbSchema["pinnedConversation"]
>;

/** What a conversation with `peers` is pinned as: the JSON of their sorted, distinct pubkeys. */
export const pinnedConversationPeers = (peers: readonly Pubkey[]): string =>
  JSON.stringify([...new Set(peers)].sort());

export interface PinnedConversationsRepository extends DomainTableRepository<
  LinkyDbSchema["pinnedConversation"]
> {
  /** Pins the conversation with `peers`, or unpins it; one already in that state writes nothing. */
  readonly setPinned: (
    peers: readonly Pubkey[],
    pinned: boolean,
  ) => Effect.Effect<void, ShardDbError | RowNotFound>;
}

/** Conversations the user pinned to the top of the contacts tab, in the never-forgotten contacts scope. */
export const makePinnedConversationsRepository = (
  store: LinkyStore,
): PinnedConversationsRepository => {
  const table = domainTableRepository(store, "contacts", "pinnedConversation");
  return {
    ...table,
    setPinned: (peers, pinned) =>
      Effect.gen(function* () {
        const key = pinnedConversationPeers(peers);
        const id = pinnedConversationIdFor(key);
        if (((yield* table.byId(id)) !== null) === pinned) return;
        yield* pinned ? table.insert({ id, peers: key }) : table.remove(id);
      }),
  };
};
