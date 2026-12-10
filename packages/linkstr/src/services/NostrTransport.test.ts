import { Effect, Exit } from "effect";
import { generateSecretKey, getEventHash, getPublicKey } from "nostr-tools";
import {
  NostrSecretKey,
  Pubkey,
  RelayUrl,
  UnixSeconds,
} from "../domain/primitives";
import { wrapRumorFor } from "../internal/giftWrap";
import { Rumor } from "../internal/nostrEvent";
import { makeRelayPoolTransport } from "./NostrTransport";
import type { RelayPool } from "./NostrTransport";

const secretKey = NostrSecretKey.make(generateSecretKey());
const pubkey = Pubkey.make(getPublicKey(secretKey));

const rumorFields = {
  pubkey,
  created_at: UnixSeconds.make(1_754_000_000),
  kind: 7,
  tags: [["p", pubkey]],
  content: "👍",
};
const event = wrapRumorFor(
  new Rumor({ ...rumorFields, id: getEventHash(rumorFields) }),
  secretKey,
  pubkey,
);

describe("loopback relay opt-in", () => {
  const local = RelayUrl.make("ws://localhost:7777");
  it("blocks publish, subscribe and fetch before opening a socket by default", async () => {
    let connected = false;
    const pool: RelayPool = {
      ensureRelay: async () => {
        connected = true;
        throw new Error("must not connect");
      },
    };
    const localTransport = makeRelayPoolTransport(pool);
    expect(
      (await Effect.runPromise(localTransport.publish([local], event)))[0]
        ?.accepted,
    ).toBe(false);
    expect(
      Exit.isFailure(
        await Effect.runPromiseExit(localTransport.fetch(local, {})),
      ),
    ).toBe(true);
    expect(
      Exit.isFailure(
        await Effect.runPromiseExit(
          localTransport.subscribe(local, [{}], () => {}),
        ),
      ),
    ).toBe(true);
    expect(connected).toBe(false);
  });
});
