import { Deferred, Effect, Exit, Layer, Option, Result, Schema } from "effect";
import {
  ClientId,
  RelayUrl,
  RumorId,
  UnixSeconds,
  type WrapId,
} from "../domain/primitives";
import { runLinkstr } from "../headless";
import { Chat } from "../chat/Chat";
import { MessageText, TextMessageDraft } from "../chat/domain";
import { decodeWrapEvent } from "../inbox/decodeWrapEvent";
import {
  hasPushMarker,
  makeIdentity,
  recipientOf,
  stubWrapTransport,
  stubWrapTransportService,
} from "../testing";
import type { SignedWrapEvent } from "../testing";
import { unwrapToRumor } from "../internal/giftWrap";
import { LinkstrIdentity } from "../services/LinkstrIdentity";
import { NostrTransport } from "../services/NostrTransport";
import { RelayPolicy } from "../services/RelayPolicy";
import { AppMessages, appMessageChannel } from "./AppMessages";
import { AppNamespace } from "./domain";
import { AppMessageReceived } from "./events";

const alice = makeIdentity();
const bob = makeIdentity();
const relay = RelayUrl.make("wss://relay.test");
const app = AppNamespace.make("platitprosim");
const clientId = ClientId.make("record-1");

const PaymentRecord = Schema.Struct({
  v: Schema.Literal(1),
  type: Schema.Literal("PaymentRecord"),
  paymentId: Schema.String,
  amountCzk: Schema.Int,
});
const channel = appMessageChannel(app, PaymentRecord);

const runWith = <A, E>(
  transport: Layer.Layer<NostrTransport>,
  program: Effect.Effect<A, E, AppMessages>,
): Promise<Exit.Exit<A, E>> =>
  Effect.runPromiseExit(
    program.pipe(
      Effect.provide(
        AppMessages.layer.pipe(
          Layer.provide(
            Layer.mergeAll(
              LinkstrIdentity.fromSecretKey(alice.secretKey),
              RelayPolicy.fixed({ readRelays: [relay], writeRelays: [relay] }),
              transport,
            ),
          ),
        ),
      ),
    ),
  );

const record = {
  v: 1,
  type: "PaymentRecord",
  paymentId: "pay-1",
  amountCzk: 12_300,
} as const;

describe("AppMessages.send", () => {
  it("reports the first acceptance once while still delivering to slow relays", async () => {
    const slow = RelayUrl.make("wss://slow.test");
    const gate = Deferred.makeUnsafe<void>();
    const accepted: WrapId[] = [];
    const transport = stubWrapTransportService([]);
    const receipt = await runLinkstr(
      {
        secretKey: alice.secretKey,
        readRelays: [relay],
        writeRelays: [slow, relay],
        transport: Layer.succeed(NostrTransport, {
          ...transport,
          publish: (targets, event) =>
            targets.includes(slow)
              ? Effect.andThen(
                  Deferred.await(gate),
                  transport.publish(targets, event),
                )
              : transport.publish(targets, event),
        }),
      },
      Effect.flatMap(AppMessages, (messages) =>
        messages.send(channel.draft(bob.pubkey, record), (id) => {
          accepted.push(id);
          Deferred.doneUnsafe(gate, Exit.void);
        }),
      ).pipe(Effect.timeout("2 seconds")),
    );
    expect(accepted).toEqual([receipt.recipientCopy.wrapId]);
    expect(receipt.recipientCopy.acceptedBy).toHaveLength(2);
  });

  it("allows only the configured app and peer to use write relays without an inbox", async () => {
    const write = RelayUrl.make("wss://write.test");
    const targets: RelayUrl[] = [];
    await runLinkstr(
      {
        secretKey: alice.secretKey,
        readRelays: [relay],
        writeRelays: [write],
        dmRelays: [relay],
        appMessageFallback: { app, peer: bob.pubkey },
        transport: stubWrapTransport(
          [],
          (_, target) => {
            targets.push(target);
            return true;
          },
          { fetch: () => Effect.succeed([]) },
        ),
      },
      Effect.gen(function* () {
        const messages = yield* AppMessages;
        const other = appMessageChannel(
          AppNamespace.make("other"),
          PaymentRecord,
        );
        yield* messages.send(channel.draft(bob.pubkey, record));
        for (const draft of [
          other.draft(bob.pubkey, record),
          channel.draft(makeIdentity().pubkey, record),
        ]) {
          expect(
            Result.isFailure(yield* Effect.result(messages.send(draft))),
          ).toBe(true);
        }
        const dm = yield* Effect.result(
          (yield* Chat).sendText(
            new TextMessageDraft({
              to: bob.pubkey,
              content: MessageText.make("support"),
            }),
          ),
        );
        expect(Result.isFailure(dm)).toBe(true);
      }),
    );
    expect(targets).toEqual([write]);
  });

  it("wraps the channel's JSON once, to the recipient only, and the recipient decodes it typed", async () => {
    const published: Array<SignedWrapEvent> = [];
    const exit = await runWith(
      stubWrapTransport(published),
      Effect.flatMap(AppMessages, (messages) =>
        messages.send(channel.draft(bob.pubkey, record, { clientId })),
      ),
    );

    assert(Exit.isSuccess(exit));
    expect(published).toHaveLength(1);
    const wrap = published[0];
    assert(wrap !== undefined);
    expect(recipientOf(wrap)).toBe(bob.pubkey);
    expect(hasPushMarker(wrap)).toBe(false);

    const rumor = Result.getOrThrow(unwrapToRumor(wrap, bob.secretKey));
    expect(rumor.id).toBe(exit.value.rumorId);
    expect(rumor.kind).toBe(24137);
    expect(rumor.tags).toEqual([
      ["p", bob.pubkey],
      ["p", alice.pubkey],
      ["client", clientId],
      ["linky", "app_message"],
      ["app", "platitprosim"],
    ]);

    const { event } = decodeWrapEvent(wrap, bob);
    assert(event instanceof AppMessageReceived);
    expect(event).toMatchObject({ from: alice.pubkey, app, clientId });
    expect(channel.decode(event)).toEqual(Option.some(record));
  });
});

describe("appMessageChannel.decode", () => {
  const received = (overrides: Partial<AppMessageReceived>) =>
    new AppMessageReceived({
      messageId: RumorId.make("ab".repeat(32)),
      from: alice.pubkey,
      app,
      content: JSON.stringify(record),
      clientId: null,
      sentAt: UnixSeconds.make(1_700_000_000),
      ...overrides,
    });

  it("ignores another app's messages and content its schema rejects", () => {
    expect(
      channel.decode(received({ app: AppNamespace.make("other") })),
    ).toEqual(Option.none());
    expect(channel.decode(received({ content: '{"v":2}' }))).toEqual(
      Option.none(),
    );
    expect(channel.decode(received({ content: "not json" }))).toEqual(
      Option.none(),
    );
  });
});
