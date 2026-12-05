import { MintUrl } from "@linky-fit/linkshu";
import { describe, expect, it, vi } from "vitest";
import { attemptAtMints, makeMintReachability } from "./mintReachability";

const dead = MintUrl.make("https://dead.example");
const live = MintUrl.make("https://live.example");
const other = MintUrl.make("https://other.example");

const answers =
  (unreachableMints: ReadonlyArray<MintUrl>) =>
  async (mint: MintUrl): Promise<"unreachable" | "answered"> =>
    unreachableMints.includes(mint) ? "unreachable" : "answered";

const isUnreachable = (outcome: string) => outcome === "unreachable";

describe("makeMintReachability", () => {
  it("ranks a recently unreachable mint last until it answers or five minutes pass", () => {
    let now = 1_000;
    const reachability = makeMintReachability(() => now);
    reachability.markUnreachable(dead);
    expect(reachability.rank([dead, live, other])).toEqual([live, other, dead]);

    reachability.markReachable(dead);
    expect(reachability.rank([dead, live])).toEqual([dead, live]);

    reachability.markUnreachable(dead);
    now += 5 * 60;
    expect(reachability.rank([dead, live])).toEqual([dead, live]);
  });
});

describe("attemptAtMints", () => {
  it("moves on from a mint that does not answer and tries it last next time", async () => {
    const reachability = makeMintReachability();
    const attempt = vi.fn(answers([dead]));
    const args = {
      mints: [dead, live] as const,
      attempt,
      unreachable: isUnreachable,
      reachability,
      isOnline: () => true,
    };

    expect(await attemptAtMints(args)).toEqual({
      mint: live,
      outcome: "answered",
    });
    expect(attempt.mock.calls.map(([mint]) => mint)).toEqual([dead, live]);

    attempt.mockClear();
    await attemptAtMints(args);
    expect(attempt.mock.calls.map(([mint]) => mint)).toEqual([live]);
  });

  it("returns the last failure when no mint answers, and still tries an unreachable one", async () => {
    const reachability = makeMintReachability();
    reachability.markUnreachable(dead);
    expect(
      await attemptAtMints({
        mints: [dead],
        attempt: answers([dead]),
        unreachable: isUnreachable,
        reachability,
        isOnline: () => true,
      }),
    ).toEqual({ mint: dead, outcome: "unreachable" });
  });

  it("stops at the first failure offline without blaming the mint", async () => {
    const reachability = makeMintReachability();
    const attempt = vi.fn(answers([dead, live]));
    expect(
      await attemptAtMints({
        mints: [dead, live] as const,
        attempt,
        unreachable: isUnreachable,
        reachability,
        isOnline: () => false,
      }),
    ).toEqual({ mint: dead, outcome: "unreachable" });
    expect(attempt).toHaveBeenCalledOnce();
    expect(reachability.rank([dead, live])).toEqual([dead, live]);
  });
});
