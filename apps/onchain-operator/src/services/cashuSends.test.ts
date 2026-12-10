import { MintUrl } from "@linky-fit/linkshu";
import {
  OutboxJobFailed,
  OutboxJobId,
  OutboxJobSucceeded,
  OutboxRef,
} from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { describe, expect, it } from "vitest";
import { createCashuSends } from "./cashuSends";
import { fakeNostr, fakeWallet, testMint } from "./testing/fakes";

const hex = makeIdentity().pubkey;

const setup = (nip05: (url: string) => Response | Error) => {
  const nostr = fakeNostr();
  const wallet = fakeWallet();
  const asked: string[] = [];
  const sends = createCashuSends({
    wallet: wallet.wallet,
    nostr: nostr.nostr,
    nip05Fetch: async (input) => {
      asked.push(String(input));
      const answer = nip05(String(input));
      if (answer instanceof Error) throw answer;
      return answer;
    },
  });
  const settle = async (result: OutboxJobSucceeded | OutboxJobFailed) => {
    for (const { refPrefix, handler } of nostr.outbox)
      if (result.ref.startsWith(refPrefix)) await handler(result);
  };
  return { sends, nostr, wallet, asked, settle };
};

const json = (body: unknown) => new Response(JSON.stringify(body));
const source = { mint: MintUrl.make(testMint), sats: 1_000 };

describe("send", () => {
  it("takes the token back when its message never left", async () => {
    const { sends, nostr, wallet, settle } = setup(() => json({}));
    await sends.send({ pubkey: hex, relays: [] }, source, 210);
    await settle(
      new OutboxJobFailed({
        jobId: OutboxJobId.make("job"),
        ref: OutboxRef.make(nostr.tokens[0]?.ref ?? ""),
        reason: "unexpected-error",
        detail: "",
      }),
    );
    expect(wallet.returned).toEqual(["send-1"]);
  });
});
