import { Effect, Layer } from "effect";
import type { Event as NostrToolsEvent } from "nostr-tools";
import { getConversationKey } from "nostr-tools/nip44";
import { wrapEvent } from "nostr-tools/nip59";
import { NostrSecretKey, RelayUrl, WrapId } from "../domain/primitives";
import { LinkstrIdentity } from "../services/LinkstrIdentity";
import { NostrTransport } from "../services/NostrTransport";
import { RelayPolicy } from "../services/RelayPolicy";
import { makeIdentity } from "../testing";
import { InboxCursorStore } from "./InboxCursorStore";
import { WrapInbox } from "./WrapInbox";
import type { WrapInboxEvent } from "./WrapInbox";

vi.mock("nostr-tools/nip44", async (importOriginal) => {
  const nip44 = await importOriginal<typeof import("nostr-tools/nip44")>();
  return { ...nip44, getConversationKey: vi.fn(nip44.getConversationKey) };
});

const relay = RelayUrl.make("wss://relay.test");
const sender = makeIdentity();
const alice = makeIdentity();
const carol = makeIdentity();

const chatTo = (
  recipient: ReturnType<typeof makeIdentity>,
  text: string,
): NostrToolsEvent =>
  wrapEvent(
    {
      created_at: 1_700_000_000,
      kind: 14,
      tags: [["p", recipient.pubkey]],
      content: text,
    },
    sender.secretKey,
    recipient.pubkey,
  );

/** One runtime over `secretKey`: fetches each wrap and returns what the inbox decoded it to. */
const decodeInOneRuntime = (
  secretKey: NostrSecretKey,
  wraps: ReadonlyArray<NostrToolsEvent>,
) =>
  Effect.gen(function* () {
    const inbox = yield* WrapInbox;
    return yield* Effect.forEach(wraps, (wrap) =>
      inbox.fetchWrapEvent(WrapId.make(wrap.id)),
    );
  }).pipe(
    Effect.provide(
      WrapInbox.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            LinkstrIdentity.fromSecretKey(secretKey),
            RelayPolicy.fixed({ readRelays: [relay], writeRelays: [] }),
            Layer.succeed(NostrTransport, {
              publish: () => Effect.succeed([]),
              subscribe: () => Effect.never,
              fetch: () => Effect.succeed(wraps),
            }),
            InboxCursorStore.inMemory,
          ),
        ),
      ),
    ),
    Effect.runPromise,
  );

const textsOf = (events: ReadonlyArray<WrapInboxEvent | null>) =>
  events.map((event) =>
    event?._tag === "ChatMessageReceived" && event.body._tag === "TextBody"
      ? event.body.text
      : (event?._tag ?? null),
  );

describe("WrapInbox seal keys", () => {
  it("derives a sender's seal key once per runtime and again in the next one", async () => {
    const wraps = [chatTo(alice, "one"), chatTo(alice, "two")];
    vi.mocked(getConversationKey).mockClear();

    expect(textsOf(await decodeInOneRuntime(alice.secretKey, wraps))).toEqual([
      "one",
      "two",
    ]);
    // One per wrap for its one-time key, one for the sender.
    expect(getConversationKey).toHaveBeenCalledTimes(3);

    vi.mocked(getConversationKey).mockClear();
    await decodeInOneRuntime(alice.secretKey, wraps.slice(0, 1));
    expect(getConversationKey).toHaveBeenCalledTimes(2);
  });

  it("unwraps for the key a reused buffer holds when its runtime starts", async () => {
    const buffer = NostrSecretKey.make(new Uint8Array(alice.secretKey));
    expect(
      textsOf(await decodeInOneRuntime(buffer, [chatTo(alice, "to alice")])),
    ).toEqual(["to alice"]);

    buffer.set(carol.secretKey);
    expect(
      textsOf(await decodeInOneRuntime(buffer, [chatTo(carol, "to carol")])),
    ).toEqual(["to carol"]);
  });
});
