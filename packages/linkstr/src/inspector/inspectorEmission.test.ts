import {
  authTemplate,
  createNonce,
  LINKAUTH_PERMISSION,
} from "@linky-fit/linkauth";
import { Effect, Fiber, Layer, Stream } from "effect";
import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools";
import type { Event as NostrToolsEvent } from "nostr-tools";
import { decrypt, encrypt, getConversationKey } from "nostr-tools/nip44";
import { nsecEncode } from "nostr-tools/nip19";
import {
  encodeImageMessageRumor,
  encodeTokenMessageRumor,
} from "../chat/codec";
import {
  CashuTokenText,
  ImageMessageDraft,
  PrivateImage,
  TokenMessageDraft,
} from "../chat/domain";
import { encodeAppMessageRumor } from "../appMessages/codec";
import { AppMessageDraft, AppNamespace } from "../appMessages/domain";
import { linkstrServices } from "../composition";
import { ClientId, Pubkey, RelayUrl, UnixSeconds } from "../domain/primitives";
import { WrapInbox } from "../inbox/WrapInbox";
import { wrapRumorFor } from "../internal/giftWrap";
import { rumorWithHash } from "../internal/nostrEvent";
import type { SignedWrapEvent } from "../internal/nostrEvent";
import { NostrConnectRequest } from "../nostrConnect/domain";
import { NostrConnect } from "../nostrConnect/NostrConnect";
import { OutboxRef } from "../outbox/domain";
import type { OutboxOperation } from "../outbox/domain";
import { Outbox } from "../outbox/Outbox";
import { observeTransport } from "../relayHealth/observeTransport";
import { RelayHealth } from "../relayHealth/RelayHealth";
import { NostrTransport, RelayPublishResult } from "../services/NostrTransport";
import { eventually, makeIdentity } from "../testing";
import type { InspectorEvent } from "./events";
import { Inspector } from "./Inspector";
import { inspectTransport } from "./inspectTransport";

const me = makeIdentity();
const sender = makeIdentity();
// Extra credential fields catch accidental emission of the consumer's config.
const identityConfig = {
  ...me,
  nsec: nsecEncode(me.secretKey),
  seedWords:
    "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about",
};

const expectNoIdentitySecrets = (
  events: ReadonlyArray<InspectorEvent>,
): void => {
  const secrets = [
    identityConfig.seedWords,
    ...[me, sender].flatMap(({ secretKey }) => [
      Buffer.from(secretKey).toString("hex"),
      nsecEncode(secretKey),
      JSON.stringify(secretKey),
      JSON.stringify(Array.from(secretKey)),
    ]),
  ];
  expect(events.length).toBeGreaterThan(0);
  for (const event of events) {
    const serialized = JSON.stringify(event);
    for (const secret of secrets) {
      expect(serialized, eventLabel(event)).not.toContain(secret);
    }
  }
};
const peer = Pubkey.make(getPublicKey(generateSecretKey()));
const relay = RelayUrl.make("wss://relay.test");

const eventLabel = (event: { _tag: string }): string =>
  "name" in event ? `${event._tag}:${String(event.name)}` : event._tag;

const attachmentKey = "01".repeat(32);
const attachmentNonce = "02".repeat(12);
const image = new PrivateImage({
  url: "https://blossom.test/image",
  fileType: "image/jpeg",
  encryptionAlgorithm: "aes-gcm",
  key: attachmentKey,
  nonce: attachmentNonce,
  encryptedSha256: "03".repeat(32),
  originalSha256: "04".repeat(32),
  encryptedSize: 1234,
  width: 640,
  height: 480,
  storageEncoding: "base64",
});
const incomingImageWrap = wrapRumorFor(
  encodeImageMessageRumor(
    new ImageMessageDraft({ to: me.pubkey, image }),
    sender.pubkey,
    UnixSeconds.make(1_754_000_000),
    ClientId.make("incoming-image"),
  ),
  sender.secretKey,
  me.pubkey,
);

const collectImageEmissions = (): Promise<InspectorEvent[]> => {
  const transport = Layer.succeed(NostrTransport, {
    publish: (relays) =>
      Effect.succeed(
        relays.map(
          (relayUrl) =>
            new RelayPublishResult({
              relay: relayUrl,
              accepted: true,
              detail: null,
            }),
        ),
      ),
    subscribe: (_relay, filters, onEvent) =>
      Effect.sync(() => {
        if (filters.some((filter) => filter.kinds?.includes(1059))) {
          onEvent(incomingImageWrap);
        }
      }).pipe(Effect.andThen(Effect.never)),
    fetch: () => Effect.succeed([incomingImageWrap]),
  });
  const layer = linkstrServices({
    ...identityConfig,
    readRelays: [relay],
    writeRelays: [relay],
    transport: inspectTransport(observeTransport(transport)),
  }).pipe(
    Layer.provideMerge(Inspector.live),
    Layer.provideMerge(RelayHealth.live),
  );

  const program = Effect.gen(function* () {
    const inspector = yield* Inspector;
    const collected: InspectorEvent[] = [];
    const consumer = yield* Stream.runForEach(inspector.events, (event) =>
      Effect.sync(() => {
        collected.push(event);
      }),
    ).pipe(Effect.forkChild);

    const outbox = yield* Outbox;
    yield* outbox.enqueue(
      { _tag: "chat.image", draft: new ImageMessageDraft({ to: peer, image }) },
      OutboxRef.make("emission-image-1"),
    );
    const inbox = yield* WrapInbox;
    const feed = yield* inbox.open({});
    yield* Stream.runHead(feed.events);
    yield* inbox.fetchWrapEvent(incomingImageWrap.id);
    // The fetch is the last emission, so once it lands the inbox rows have too.
    yield* eventually(() =>
      ["outbox.job", "inbox.fetchWrapEvent"].every((name) =>
        collected.some((event) => eventLabel(event).includes(name)),
      ),
    );
    yield* Fiber.interrupt(consumer);
    return collected;
  });

  return Effect.runPromise(Effect.scoped(Effect.provide(program, layer)));
};

const cashuToken = `cashuA${Buffer.from(
  JSON.stringify({
    token: [
      { mint: "https://mint.test", proofs: [{ amount: 8, secret: "s" }] },
    ],
    unit: "sat",
  }),
)
  .toString("base64url")
  .replace(/=+$/g, "")}`;
const incomingTokenWrap = wrapRumorFor(
  encodeTokenMessageRumor(
    new TokenMessageDraft({
      to: me.pubkey,
      token: CashuTokenText.make(cashuToken),
    }),
    sender.pubkey,
    UnixSeconds.make(1_754_000_001),
    ClientId.make("incoming-token"),
  ),
  sender.secretKey,
  me.pubkey,
);

/** Enqueues `operation` and receives `incomingWrap`, like a token round trip. */
const collectWrapEmissions = (
  incomingWrap: SignedWrapEvent,
  operation: OutboxOperation,
): Promise<InspectorEvent[]> => {
  const transport = Layer.succeed(NostrTransport, {
    publish: (relays) =>
      Effect.succeed(
        relays.map(
          (relayUrl) =>
            new RelayPublishResult({
              relay: relayUrl,
              accepted: true,
              detail: null,
            }),
        ),
      ),
    subscribe: (_relay, filters, onEvent) =>
      Effect.sync(() => {
        if (filters.some((filter) => filter.kinds?.includes(1059))) {
          onEvent(incomingWrap);
        }
      }).pipe(Effect.andThen(Effect.never)),
    fetch: () => Effect.succeed([incomingWrap]),
  });
  const layer = linkstrServices({
    ...identityConfig,
    readRelays: [relay],
    writeRelays: [relay],
    transport: inspectTransport(observeTransport(transport)),
  }).pipe(
    Layer.provideMerge(Inspector.live),
    Layer.provideMerge(RelayHealth.live),
  );

  const program = Effect.gen(function* () {
    const inspector = yield* Inspector;
    const collected: InspectorEvent[] = [];
    const consumer = yield* Stream.runForEach(inspector.events, (event) =>
      Effect.sync(() => {
        collected.push(event);
      }),
    ).pipe(Effect.forkChild);

    const outbox = yield* Outbox;
    yield* outbox.enqueue(operation, OutboxRef.make("emission-wrap-1"));
    const inbox = yield* WrapInbox;
    const feed = yield* inbox.open({});
    yield* Stream.runHead(feed.events);
    yield* inbox.fetchWrapEvent(incomingWrap.id);
    // The fetch is the last emission, so once it lands the inbox rows have too.
    yield* eventually(() =>
      ["outbox.job", "inbox.fetchWrapEvent"].every((name) =>
        collected.some((event) => eventLabel(event).includes(name)),
      ),
    );
    yield* Fiber.interrupt(consumer);
    return collected;
  });

  return Effect.runPromise(Effect.scoped(Effect.provide(program, layer)));
};

const collectTokenEmissions = (): Promise<InspectorEvent[]> =>
  collectWrapEmissions(incomingTokenWrap, {
    _tag: "chat.token",
    draft: new TokenMessageDraft({
      to: peer,
      token: CashuTokenText.make(cashuToken),
    }),
  });

const appMessageSecret = JSON.stringify({
  type: "LockedToken",
  token: cashuToken,
});
const appMessageDraft = (to: Pubkey) =>
  new AppMessageDraft({
    to,
    app: AppNamespace.make("emission-test"),
    content: appMessageSecret,
  });
const incomingAppMessageWrap = wrapRumorFor(
  encodeAppMessageRumor(
    appMessageDraft(me.pubkey),
    sender.pubkey,
    UnixSeconds.make(1_754_000_002),
    ClientId.make("incoming-app-message"),
  ),
  sender.secretKey,
  me.pubkey,
);

describe("inspector emission never carries cashu tokens", () => {
  it.each([false, true])(
    "keeps group content out of inspector rows (edit %s)",
    async (edit) => {
      const wrap = wrapRumorFor(
        rumorWithHash({
          pubkey: sender.pubkey,
          created_at: UnixSeconds.make(1_754_000_001),
          kind: 14,
          tags: [
            ["p", me.pubkey],
            ["p", peer],
            ["subject", cashuToken],
            ...(edit ? [["edited_from", "ab".repeat(32)]] : []),
          ],
          content: cashuToken,
        }),
        sender.secretKey,
        me.pubkey,
      );
      const collected = await collectWrapEmissions(wrap, {
        _tag: "appMessage",
        draft: appMessageDraft(peer),
      });
      const serialized = JSON.stringify(collected);
      expect(serialized).toContain("GroupMessageReceived");
      expect(serialized).not.toContain(cashuToken);
    },
  );

  it("keeps group image keys out of inspector rows", async () => {
    const direct = encodeImageMessageRumor(
      new ImageMessageDraft({ to: me.pubkey, image }),
      sender.pubkey,
      UnixSeconds.make(1_754_000_000),
      ClientId.make("group-image"),
    );
    const wrap = wrapRumorFor(
      rumorWithHash({ ...direct, tags: [...direct.tags, ["p", peer]] }),
      sender.secretKey,
      me.pubkey,
    );
    const serialized = JSON.stringify(
      await collectWrapEmissions(wrap, {
        _tag: "appMessage",
        draft: appMessageDraft(peer),
      }),
    );
    expect(serialized).toContain("GroupMessageReceived");
    expect(serialized).not.toContain(attachmentKey);
    expect(serialized).not.toContain(attachmentNonce);
  });

  it("redacts the token on every send, outbox, and inbox row", async () => {
    const collected = await collectTokenEmissions();
    expectNoIdentitySecrets(collected);
    const labels = collected.map(eventLabel);

    expect(labels).toContain("OperationSucceeded:chat.sendToken");
    expect(labels).toContain("InboxRouted");

    for (const event of collected) {
      const serialized = JSON.stringify(event);
      expect(serialized, eventLabel(event)).not.toContain(cashuToken);
    }
  });
});

describe("inspector emission never carries app message content", () => {
  it("redacts the content on every send, outbox, and inbox row", async () => {
    const collected = await collectWrapEmissions(incomingAppMessageWrap, {
      _tag: "appMessage",
      draft: appMessageDraft(peer),
    });
    expectNoIdentitySecrets(collected);
    const labels = collected.map(eventLabel);

    expect(labels).toContain("PlainOperationSucceeded:outbox.enqueue");
    expect(labels).toContain("OperationSucceeded:appMessages.send");
    expect(labels).toContain("InboxRouted");
    for (const event of collected) {
      const serialized = JSON.stringify(event);
      expect(serialized, eventLabel(event)).not.toContain("LockedToken");
      expect(serialized, eventLabel(event)).not.toContain(cashuToken);
    }
  });
});

describe("inspector emission never carries attachment keys", () => {
  it("redacts image key and nonce on every send, outbox, and inbox row", async () => {
    const collected = await collectImageEmissions();
    expectNoIdentitySecrets(collected);
    const labels = collected.map(eventLabel);

    expect(labels).toContain("PlainOperationSucceeded:outbox.enqueue");
    expect(labels).toContain("OperationSucceeded:chat.sendImage");
    expect(labels).toContain("PlainOperationSucceeded:outbox.job");
    expect(labels).toContain("InboxRouted");
    expect(labels).toContain("PlainOperationSucceeded:inbox.fetchWrapEvent");

    const mentioningImage = collected.filter((event) =>
      JSON.stringify(event).includes(image.url),
    );
    expect(mentioningImage.map(eventLabel)).toEqual(
      expect.arrayContaining([
        "PlainOperationSucceeded:outbox.enqueue",
        "OperationSucceeded:chat.sendImage",
        "InboxRouted",
        "PlainOperationSucceeded:inbox.fetchWrapEvent",
      ]),
    );
    for (const event of collected) {
      const serialized = JSON.stringify(event);
      expect(serialized, eventLabel(event)).not.toContain(attachmentKey);
      expect(serialized, eventLabel(event)).not.toContain(attachmentNonce);
    }
  });
});

const loginSecret = "nostr-connect-login-secret";

const collectNostrConnectEmissions = (): Promise<InspectorEvent[]> => {
  const site = makeIdentity();
  const siteKey = getConversationKey(site.secretKey, me.pubkey);
  const listeners: Array<(event: NostrToolsEvent) => void> = [];
  const signRequest = finalizeEvent(
    {
      kind: 24133,
      tags: [["p", me.pubkey]],
      content: encrypt(
        JSON.stringify({
          id: "sign",
          method: "sign_event",
          params: [
            JSON.stringify(
              authTemplate({
                audience: "https://site.test",
                nonce: createNonce(),
              }),
            ),
          ],
        }),
        siteKey,
      ),
      created_at: Math.floor(Date.now() / 1000),
    },
    site.secretKey,
  );
  const transport = Layer.succeed(NostrTransport, {
    publish: (relays, event) =>
      Effect.sync(() => {
        const reply = decrypt(event.content, siteKey);
        if (reply.includes(loginSecret)) {
          for (const listener of listeners) listener(signRequest);
        }
        return relays.map(
          (relayUrl) =>
            new RelayPublishResult({
              relay: relayUrl,
              accepted: true,
              detail: null,
            }),
        );
      }),
    subscribe: (_relay, _filter, onEvent, options) =>
      Effect.sync(() => {
        listeners.push(onEvent);
        options?.onEose?.();
      }).pipe(Effect.andThen(Effect.never)),
    fetch: () => Effect.succeed([]),
  });
  const layer = linkstrServices({
    ...identityConfig,
    readRelays: [relay],
    writeRelays: [relay],
    transport: inspectTransport(observeTransport(transport)),
  }).pipe(
    Layer.provideMerge(Inspector.live),
    Layer.provideMerge(RelayHealth.live),
  );

  const program = Effect.gen(function* () {
    const inspector = yield* Inspector;
    const collected: InspectorEvent[] = [];
    const consumer = yield* Stream.runForEach(inspector.events, (event) =>
      Effect.sync(() => {
        collected.push(event);
      }),
    ).pipe(Effect.forkChild);
    const connect = yield* NostrConnect;
    yield* connect.login(
      new NostrConnectRequest({
        clientPubkey: site.pubkey,
        relays: [relay],
        secret: loginSecret,
        perms: [LINKAUTH_PERMISSION],
        name: null,
        url: "https://site.test",
        image: null,
      }),
    );
    yield* Effect.sleep("20 millis");
    yield* Fiber.interrupt(consumer);
    return collected;
  });

  return Effect.runPromise(Effect.scoped(Effect.provide(program, layer)));
};

describe("inspector emission never carries the nostr connect secret", () => {
  it("keeps the login secret out of operation and wire rows", async () => {
    const collected = await collectNostrConnectEmissions();
    expectNoIdentitySecrets(collected);
    const labels = collected.map(eventLabel);
    expect(labels).toContain("PlainOperationSucceeded:nostrConnect.login");
    expect(
      labels.filter((label) => label === "WirePlainPublished"),
    ).toHaveLength(2);
    for (const event of collected) {
      expect(JSON.stringify(event), eventLabel(event)).not.toContain(
        loginSecret,
      );
    }
  });
});
