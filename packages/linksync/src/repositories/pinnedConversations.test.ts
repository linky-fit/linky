import { Pubkey } from "@linky-fit/linkstr";
import { linkyStore, runNow } from "../testing/linky";
import { makePinnedConversationsRepository } from "./pinnedConversations";

const alice = Pubkey.make("a1".repeat(32));
const bob = Pubkey.make("ef".repeat(32));

describe("pinned conversations repository", () => {
  it("keeps one row per set of peers, whatever their order", () => {
    const { store } = linkyStore();
    const pinned = makePinnedConversationsRepository(store);
    runNow(pinned.setPinned([bob, alice], true));
    runNow(pinned.setPinned([alice, bob], true));
    runNow(pinned.setPinned([alice], true));
    expect(runNow(pinned.all).map((row) => row.peers)).toEqual(
      expect.arrayContaining([
        JSON.stringify([alice, bob]),
        JSON.stringify([alice]),
      ]),
    );
    expect(runNow(pinned.all)).toHaveLength(2);
    runNow(pinned.setPinned([bob, alice], false));
    expect(runNow(pinned.all).map((row) => row.peers)).toEqual([
      JSON.stringify([alice]),
    ]);
  });
});
