import { Effect, Result, Schema, Stream, Option } from "effect";
import { finalizeEvent } from "nostr-tools";
import { SimplePool, useWebSocketImplementation } from "nostr-tools/pool";
import { makeRelayPoolTransport } from "../services/NostrTransport";
import { acquireRelayPool } from "./relayPoolLifetime";
import { decrypt, encrypt, getConversationKey } from "nostr-tools/nip44";
import type { ExternalSigner } from "../services/LinkstrIdentity";
import { Outbox } from "../outbox/Outbox";
import { OutboxRef } from "../outbox/domain";
import { MessageText, TextMessageDraft } from "../chat/domain";
import { runLinkstr } from "../headless";
import { RelayUrl } from "../domain/primitives";
import {
  makeIdentity,
  stubPlainTransport,
  stubWrapTransport,
  type SignedPlainEvent,
} from "../testing";
import { PrivateContacts } from "../privateContacts/PrivateContacts";
import { UnixSeconds } from "../domain/primitives";
import { NostrTags, rumorWithHash } from "./nostrEvent";
import { signExternal } from "./externalSigner";
import { wrapForIdentity, unwrapForIdentity, unwrapToRumor } from "./giftWrap";

const eventTemplate = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      kind: Schema.Int,
      created_at: Schema.Int,
      tags: NostrTags,
      content: Schema.String,
    }),
  ),
);
const alice = makeIdentity();
const bob = makeIdentity();
const external = ({ pubkey, secretKey }: typeof alice): ExternalSigner => ({
  pubkey,
  signEvent: async (json) => finalizeEvent(eventTemplate(json), secretKey).sig,
  encrypt: async (peer, text) =>
    encrypt(text, getConversationKey(secretKey, peer)),
  decrypt: async (peer, payload) =>
    decrypt(payload, getConversationKey(secretKey, peer)),
});
const rumor = rumorWithHash({
  pubkey: alice.pubkey,
  created_at: UnixSeconds.make(1700000000),
  kind: 14,
  tags: [["p", bob.pubkey]],
  content: "hello",
});

it("reopens an authenticated relay after the signer refuses concurrent reads", async () => {
  const parseFrame = Schema.decodeUnknownSync(
    Schema.fromJsonString(Schema.Array(Schema.Unknown)),
  );
  class AuthSocket {
    onopen?: () => void;
    onmessage?: (message: { data: string }) => void;
    authenticated = false;
    constructor() {
      queueMicrotask(() => {
        this.onopen?.();
        this.receive("AUTH", "challenge");
      });
    }
    receive(...frame: (string | boolean)[]) {
      this.onmessage?.({ data: JSON.stringify(frame) });
    }
    send(frame: string) {
      const [type, value] = parseFrame(frame);
      if (
        type === "AUTH" &&
        Schema.is(Schema.Struct({ id: Schema.String }))(value)
      ) {
        this.authenticated = true;
        this.receive("OK", value.id, true, "");
      } else if (type === "REQ" && typeof value === "string") {
        if (this.authenticated) this.receive("EOSE", value);
        else this.receive("CLOSED", value, "auth-required: sign");
      }
    }
    close() {}
  }
  useWebSocketImplementation(AuthSocket);
  const pool = new SimplePool();
  useWebSocketImplementation(WebSocket);
  const relay = RelayUrl.make("wss://auth.test");
  const signer = external(alice);
  const signEvent = vi
    .fn(signer.signEvent)
    .mockRejectedValueOnce(new Error("locked"));
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const tracked = yield* acquireRelayPool(() => pool);
        const transport = makeRelayPoolTransport(tracked, {
          auth: { signer: { ...signer, signEvent }, relays: [relay] },
        });
        const read = transport.fetch(relay, {});
        const failures = yield* Effect.all(
          [Effect.result(read), Effect.result(read)],
          { concurrency: "unbounded" },
        );
        expect(failures.every(Result.isFailure)).toBe(true);
        expect(yield* read).toEqual([]);
        expect(signEvent).toHaveBeenCalledTimes(2);
      }),
    ),
  );
});

it("interoperates with local gift wraps and distinguishes signer unavailability", async () => {
  const wrap = await Effect.runPromise(
    wrapForIdentity(rumor, external(alice), bob.pubkey),
  );
  expect(Result.getOrThrow(unwrapToRumor(wrap, bob.secretKey))).toEqual(rumor);
  const unavailable = {
    ...external(bob),
    decrypt: async () => {
      throw new Error("locked");
    },
  };
  expect(await Effect.runPromise(unwrapForIdentity(wrap, unavailable))).toEqual(
    Result.fail("signer-unavailable"),
  );
  expect(
    await Effect.runPromise(unwrapForIdentity(wrap, external(bob))),
  ).toEqual(Result.succeed(rumor));
});

it("shares one encrypted contact set across local and external signing and stops on a refused read", async () => {
  const events: SignedPlainEvent[] = [];
  const relay = RelayUrl.make("wss://relay.test");
  const config = {
    readRelays: [relay],
    writeRelays: [relay],
    transport: stubPlainTransport(events, undefined, {
      fetch: () => Effect.succeed([...events]),
    }),
  };
  const publish = Effect.flatMap(PrivateContacts, (c) =>
    c.publish([bob.pubkey]),
  );
  const signer = external(alice);
  const local = { ...config, secretKey: alice.secretKey };
  await runLinkstr(local, publish);
  await runLinkstr(
    { ...config, signer },
    Effect.flatMap(PrivateContacts, (c) => c.publish([])),
  );
  expect(events[1]?.tags).toEqual(events[0]?.tags);
  expect(events[1]?.content).not.toContain(bob.pubkey);
  expect(
    await runLinkstr(
      local,
      Effect.flatMap(PrivateContacts, (c) => c.fetch()),
    ),
  ).toEqual([{ pubkey: bob.pubkey, list: "Contacts" }]);
  const locked = {
    ...signer,
    decrypt: async () => {
      throw new Error("locked");
    },
  };
  expect(
    await runLinkstr({ ...config, signer: locked }, Effect.flip(publish)),
  ).toMatchObject({ _tag: "ContactSetConflict", reason: "unreadable" });
  const invalid = {
    ...signer,
    encrypt: async (_peer: string, text: string) => text,
  };
  expect(
    await runLinkstr({ ...config, signer: invalid }, Effect.flip(publish)),
  ).toMatchObject({ _tag: "SignerUnavailable" });
  expect(events).toHaveLength(2);
});

it("rejects a signature from a different account", async () => {
  await expect(
    signExternal(
      { ...external(alice), signEvent: external(bob).signEvent },
      rumor,
    ),
  ).rejects.toThrow();
});

it("keeps a send queued until the same signer can sign again", async () => {
  const signer = external(alice);
  let refused = false;
  const relay = RelayUrl.make("wss://relay.test");
  const result = await runLinkstr(
    {
      signer: {
        ...signer,
        signEvent: async (event) => {
          if (!refused) {
            refused = true;
            throw new Error("locked");
          }
          return signer.signEvent(event);
        },
      },
      readRelays: [relay],
      writeRelays: [relay],
      transport: stubWrapTransport([]),
    },
    Effect.gen(function* () {
      const outbox = yield* Outbox;
      yield* outbox.enqueue(
        {
          _tag: "chat.text",
          draft: new TextMessageDraft({
            to: bob.pubkey,
            content: MessageText.make("hi"),
          }),
        },
        OutboxRef.make("message"),
      );
      return yield* Stream.runHead(outbox.results);
    }),
  );
  expect(Option.getOrThrow(result)._tag).toBe("OutboxJobSucceeded");
});
