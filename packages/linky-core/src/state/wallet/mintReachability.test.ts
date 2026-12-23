import { MintUrl } from "@linky-fit/linkshu";
import { describe, expect, it, vi } from "vitest";
import { attemptAtMints, makeMintReachability } from "./mintReachability";

const dead = MintUrl.make("https://dead.example");
const live = MintUrl.make("https://live.example");

const answers =
  (unreachableMints: ReadonlyArray<MintUrl>) =>
  async (mint: MintUrl): Promise<"unreachable" | "answered"> =>
    unreachableMints.includes(mint) ? "unreachable" : "answered";

const refusalOf = (outcome: string) =>
  outcome === "unreachable" ? "unreachable" : null;

describe("attemptAtMints", () => {
  it("moves on from a mint that does not answer and tries it last next time", async () => {
    const reachability = makeMintReachability();
    const attempt = vi.fn(answers([dead]));
    const args = {
      mints: [dead, live] as const,
      attempt,
      refusal: refusalOf,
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

  it.each([
    { why: "both short", refusals: ["short", "short"], reported: dead },
    {
      why: "an unreachable mint after a short one",
      refusals: ["short", "unreachable"],
      reported: live,
    },
    {
      why: "an unreachable mint before a short one",
      refusals: ["unreachable", "short"],
      reported: dead,
    },
  ] as const)(
    "reports the refusal worth retrying when no mint pays: $why",
    async ({ refusals, reported }) => {
      const reachability = makeMintReachability();
      const outcome = await attemptAtMints({
        mints: [dead, live] as const,
        attempt: async (mint) => refusals[mint === dead ? 0 : 1],
        refusal: (refusal) => refusal,
        reachability,
        isOnline: () => true,
      });
      expect(outcome.mint).toBe(reported);
      expect([dead, live].map(reachability.isUnreachable)).toEqual(
        refusals.map((refusal) => refusal === "unreachable"),
      );
    },
  );

  it("stops at the first failure offline without blaming the mint", async () => {
    const reachability = makeMintReachability();
    const attempt = vi.fn(answers([dead, live]));
    expect(
      await attemptAtMints({
        mints: [dead, live] as const,
        attempt,
        refusal: refusalOf,
        reachability,
        isOnline: () => false,
      }),
    ).toEqual({ mint: dead, outcome: "unreachable" });
    expect(attempt).toHaveBeenCalledOnce();
    expect(reachability.rank([dead, live])).toEqual([dead, live]);
  });
});
