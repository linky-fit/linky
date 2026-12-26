import { Effect, Layer, Option, Result, Stream } from "effect";
import { Chat } from "../chat/Chat";
import {
  ChatMessageReceipt,
  MessageText,
  TextMessageDraft,
} from "../chat/domain";
import { ClientId, RelayUrl, RumorId, UnixSeconds } from "../domain/primitives";
import { unwrapToRumor } from "../internal/giftWrap";
import type { SignedWrapEvent } from "../internal/nostrEvent";
import { Emoji, ReactionDraft, RetractionDraft } from "../reactions/domain";
import { Reactions } from "../reactions/Reactions";
import { LinkstrIdentity } from "../services/LinkstrIdentity";
import type { LinkstrIdentityService } from "../services/LinkstrIdentity";
import { NostrTransport } from "../services/NostrTransport";
import { RelayPolicy } from "../services/RelayPolicy";
import {
  hasPushMarker,
  makeIdentity,
  recipientOf,
  stubWrapTransport,
  stubWrapTransportService,
} from "../testing";
import { OutboxRef } from "./domain";
import type { OutboxOperation } from "./domain";
import { AppMessages } from "../appMessages/AppMessages";
import { Outbox, outboxRumorId } from "./Outbox";
import { OutboxStore } from "./OutboxStore";
import type { OutboxStoreService } from "./OutboxStore";

const alice = makeIdentity();
const bob = makeIdentity();
const relay = RelayUrl.make("wss://relay.test");

const makeStore = (): OutboxStoreService =>
  Effect.runSync(OutboxStore.pipe(Effect.provide(OutboxStore.inMemory)));

/** `behavior.accept` is read per publish, so a test can flip it mid-run. */
const stubTransport = (
  published: Array<SignedWrapEvent>,
  behavior: { accept: boolean },
): Layer.Layer<NostrTransport> =>
  stubWrapTransport(published, () => behavior.accept);

const outboxLayer = (
  identity: LinkstrIdentityService,
  store: OutboxStoreService,
  transport: Layer.Layer<NostrTransport>,
  relays = [relay],
): Layer.Layer<Outbox> =>
  Outbox.layer.pipe(
    Layer.provide([
      // Only the sends get the transport: the outbox must do without one.
      Layer.mergeAll(Chat.layer, Reactions.layer, AppMessages.layer).pipe(
        Layer.provide([
          LinkstrIdentity.fromSecretKey(identity.secretKey),
          RelayPolicy.fixed({ readRelays: relays, writeRelays: relays }),
          transport,
        ]),
      ),
      LinkstrIdentity.fromSecretKey(identity.secretKey),
      Layer.succeed(OutboxStore, store),
    ]),
  );

const runOutbox = <A>(
  layer: Layer.Layer<Outbox>,
  program: Effect.Effect<A, never, Outbox>,
): Promise<A> => Effect.runPromise(program.pipe(Effect.provide(layer)));

const textOp = (
  content: string,
  options?: { readonly clientId?: ClientId; readonly sentAt?: UnixSeconds },
): OutboxOperation => ({
  _tag: "chat.text",
  draft: new TextMessageDraft({
    to: bob.pubkey,
    content: MessageText.make(content),
    ...(options?.clientId === undefined ? {} : { clientId: options.clientId }),
    ...(options?.sentAt === undefined ? {} : { sentAt: options.sentAt }),
  }),
});

const rumorsForBob = (published: ReadonlyArray<SignedWrapEvent>) =>
  published
    .filter((wrap) => recipientOf(wrap) === bob.pubkey)
    .map((wrap) => Result.getOrThrow(unwrapToRumor(wrap, bob.secretKey)));

describe("Outbox", () => {
  it("retries every 5 s while the transport was just woken", async () => {
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    const published: Array<SignedWrapEvent> = [];
    const transport = Layer.succeed(NostrTransport, {
      ...stubWrapTransportService(published, () => false),
      woken: Effect.void,
    });
    const running = runOutbox(
      outboxLayer(alice, makeStore(), transport).pipe(Layer.provide(transport)),
      Effect.gen(function* () {
        const outbox = yield* Outbox;
        yield* outbox.enqueue(textOp("hi"), OutboxRef.make("hi"));
        yield* Effect.sleep(13_000);
      }),
    );
    await vi.advanceTimersByTimeAsync(13_000);
    await running;
    // After 0, 1, 3, 7 and 12 s; without the wakeup the fifth comes after 15 s.
    expect(rumorsForBob(published)).toHaveLength(5);
  });

  it("keeps FIFO per peer while an unreachable inbox retries", async () => {
    const published: SignedWrapEvent[] = [];
    const carol = makeIdentity();
    const result = await runOutbox(
      outboxLayer(
        alice,
        makeStore(),
        stubWrapTransport(
          published,
          (wrap) => recipientOf(wrap) !== bob.pubkey,
        ),
      ),
      Effect.gen(function* () {
        const outbox = yield* Outbox;
        yield* outbox.enqueue(textOp("first"), OutboxRef.make("one"));
        yield* outbox.enqueue(textOp("second"), OutboxRef.make("two"));
        yield* outbox.enqueue(
          {
            _tag: "chat.text",
            draft: new TextMessageDraft({
              to: carol.pubkey,
              content: MessageText.make("third"),
            }),
          },
          OutboxRef.make("three"),
        );
        return yield* Stream.runHead(outbox.results);
      }),
    );
    expect(Option.getOrThrow(result).ref).toBe("three");
    expect(rumorsForBob(published).map((r) => r.content)).toEqual(["first"]);
  });

  it("sends the next message once one relay has the last, and reports none before every relay answered", async () => {
    const published: Array<SignedWrapEvent> = [];
    const store = makeStore();
    const hanging = RelayUrl.make("wss://hanging.test");
    const stub = stubWrapTransportService(published);
    const enqueued: Array<RumorId> = [];

    const early = await runOutbox(
      outboxLayer(
        alice,
        store,
        Layer.succeed(NostrTransport, {
          ...stub,
          publish: (relays, event) =>
            relays.includes(hanging)
              ? Effect.never
              : stub.publish(relays, event),
        }),
        [relay, hanging],
      ),
      Effect.gen(function* () {
        const outbox = yield* Outbox;
        for (const text of ["first", "second", "third"]) {
          const { rumorId } = yield* outbox.enqueue(
            textOp(text),
            OutboxRef.make(text),
          );
          enqueued.push(rumorId);
        }
        yield* Effect.promise(() =>
          vi.waitFor(() =>
            expect(rumorsForBob(published).map((rumor) => rumor.id)).toEqual(
              enqueued,
            ),
          ),
        );
        return yield* Stream.runHead(outbox.results).pipe(
          Effect.timeoutOption(50),
        );
      }),
    );
    expect(Option.isNone(early)).toBe(true);

    expect(published.every(hasPushMarker)).toBe(true);

    published.length = 0;
    const results = await runOutbox(
      outboxLayer(alice, store, stubTransport(published, { accept: true })),
      Effect.gen(function* () {
        const outbox = yield* Outbox;
        return yield* Stream.runCollect(Stream.take(outbox.results, 3));
      }),
    );
    expect(rumorsForBob(published).map((rumor) => rumor.id)).toEqual(enqueued);
    expect(published.some(hasPushMarker)).toBe(false);
    expect(Array.from(results, (result) => result.ref).sort()).toEqual([
      "first",
      "second",
      "third",
    ]);
  });

  describe("when the write that ends a sent job fails once", () => {
    const failingStore = () => {
      const store = makeStore();
      let failures = 0;
      return {
        store,
        failures: () => failures,
        failing: {
          ...store,
          update: (job) =>
            Effect.suspend(() => {
              if (job.state._tag !== "awaiting-ack" || failures > 0)
                return store.update(job);
              failures++;
              throw new Error("QuotaExceededError");
            }),
        } satisfies OutboxStoreService,
      };
    };

    it("reports the job in the same session without sending it again", async () => {
      const published: Array<SignedWrapEvent> = [];
      const { store, failing } = failingStore();
      const { result, stored } = await runOutbox(
        outboxLayer(alice, failing, stubTransport(published, { accept: true })),
        Effect.gen(function* () {
          const outbox = yield* Outbox;
          yield* outbox.enqueue(textOp("hi"), OutboxRef.make("hi"));
          const result = yield* Stream.runHead(outbox.results);
          return {
            result,
            stored: yield* store.loadAll,
          };
        }),
      );
      expect(Option.getOrThrow(result)).toMatchObject({
        _tag: "OutboxJobSucceeded",
        ref: "hi",
      });
      expect(stored.map((job) => job.state._tag)).toEqual(["awaiting-ack"]);
      expect(rumorsForBob(published)).toHaveLength(1);
    });

    it("sends the same rumor again without a push mark after a restart", async () => {
      const published: Array<SignedWrapEvent> = [];
      const { store, failing, failures } = failingStore();
      const transport = stubTransport(published, { accept: true });
      const { rumorId } = await runOutbox(
        outboxLayer(alice, failing, transport),
        Effect.gen(function* () {
          const outbox = yield* Outbox;
          const receipt = yield* outbox.enqueue(
            textOp("hi"),
            OutboxRef.make("hi"),
          );
          yield* Effect.promise(() =>
            vi.waitFor(() => expect(failures()).toBe(1)),
          );
          return receipt;
        }),
      );
      const firstCopies = published.splice(0);
      const result = await runOutbox(
        outboxLayer(alice, store, transport),
        Effect.flatMap(Outbox, (outbox) => Stream.runHead(outbox.results)),
      );
      expect(Option.getOrThrow(result)._tag).toBe("OutboxJobSucceeded");
      expect(
        rumorsForBob([...firstCopies, ...published]).map((rumor) => rumor.id),
      ).toEqual([rumorId, rumorId]);
      expect(firstCopies.some(hasPushMarker)).toBe(true);
      expect(published.some(hasPushMarker)).toBe(false);
    });
  });

  it("returns a deterministic rumorId equal to the delivered rumor id", async () => {
    const published: Array<SignedWrapEvent> = [];
    const store = makeStore();
    const clientId = ClientId.make("client-outbox");
    const sentAt = UnixSeconds.make(1_700_000_000);

    const { receipt, result } = await runOutbox(
      outboxLayer(alice, store, stubTransport(published, { accept: true })),
      Effect.gen(function* () {
        const outbox = yield* Outbox;
        const receipt = yield* outbox.enqueue(
          textOp("hello", { clientId, sentAt }),
          OutboxRef.make("row-1"),
        );
        const result = yield* Stream.runHead(outbox.results);
        return { receipt, result };
      }),
    );

    expect(receipt.clientId).toBe(clientId);
    expect(receipt.sentAt).toBe(sentAt);
    const terminal = Option.getOrThrow(result);
    assert(terminal._tag === "OutboxJobSucceeded");
    expect(terminal.jobId).toBe(receipt.jobId);
    expect(terminal.ref).toBe("row-1");
    assert(terminal.receipt instanceof ChatMessageReceipt);
    expect(terminal.receipt.rumorId).toBe(receipt.rumorId);
    expect(terminal.receipt.clientId).toBe(clientId);
    expect(terminal.receipt.sentAt).toBe(sentAt);

    const rumors = rumorsForBob(published);
    expect(rumors).toHaveLength(1);
    expect(rumors[0]?.id).toBe(receipt.rumorId);
    expect(rumors[0]?.created_at).toBe(sentAt);
    expect(
      outboxRumorId(textOp("hello", { clientId, sentAt }), alice.pubkey),
    ).toBe(receipt.rumorId);
  });

  it("re-emits unacked terminals on rebuild and forgets them after ack", async () => {
    const published: Array<SignedWrapEvent> = [];
    const store = makeStore();
    const transport = stubTransport(published, { accept: true });

    const receipt = await runOutbox(
      outboxLayer(alice, store, transport),
      Effect.gen(function* () {
        const outbox = yield* Outbox;
        const receipt = yield* outbox.enqueue(
          textOp("hello"),
          OutboxRef.make("row-1"),
        );
        yield* Stream.runHead(outbox.results); // delivered, deliberately not acked
        return receipt;
      }),
    );

    const replayed = await runOutbox(
      outboxLayer(alice, store, transport),
      Effect.gen(function* () {
        const outbox = yield* Outbox;
        const replayed = yield* Stream.runHead(outbox.results);
        yield* outbox.ack(receipt.jobId);
        return replayed;
      }),
    );

    const terminal = Option.getOrThrow(replayed);
    expect(terminal._tag).toBe("OutboxJobSucceeded");
    expect(terminal.jobId).toBe(receipt.jobId);
    expect(published).toHaveLength(2); // the replay did not re-send anything
    expect(await Effect.runPromise(store.loadAll)).toEqual([]);

    const afterAck = await runOutbox(
      outboxLayer(alice, store, transport),
      Effect.gen(function* () {
        const outbox = yield* Outbox;
        return yield* Stream.runHead(outbox.results).pipe(
          Effect.timeout(100),
          Effect.option,
        );
      }),
    );
    expect(Option.isNone(afterAck)).toBe(true);
  });

  it("sends a retraction left unsent by an earlier run, once and after its reaction", async () => {
    const published: Array<SignedWrapEvent> = [];
    const store = makeStore();

    const [reaction, retraction] = await runOutbox(
      outboxLayer(alice, store, stubTransport([], { accept: false })),
      Effect.gen(function* () {
        const outbox = yield* Outbox;
        const reaction = yield* outbox.enqueue(
          {
            _tag: "reaction",
            draft: new ReactionDraft({
              to: bob.pubkey,
              target: RumorId.make("ab".repeat(32)),
              targetKind: "text",
              targetAuthor: bob.pubkey,
              emoji: Emoji.make("👍"),
            }),
          },
          OutboxRef.make("reaction"),
        );
        const retraction = yield* outbox.enqueue(
          {
            _tag: "reaction.retract",
            draft: new RetractionDraft({
              to: bob.pubkey,
              reactionIds: [reaction.rumorId],
            }),
          },
          OutboxRef.make("retraction"),
        );
        return [reaction, retraction];
      }),
    );

    await runOutbox(
      outboxLayer(alice, store, stubTransport(published, { accept: true })),
      Effect.gen(function* () {
        const outbox = yield* Outbox;
        yield* outbox.results.pipe(
          Stream.take(2),
          Stream.runForEach((result) => outbox.ack(result.jobId)),
        );
      }),
    );

    const rumors = rumorsForBob(published);
    expect(rumors.map((rumor) => rumor.id)).toEqual([
      reaction.rumorId,
      retraction.rumorId,
    ]);
    expect(rumors[1]?.tags.filter(([name]) => name === "e")).toEqual([
      ["e", reaction.rumorId],
    ]);
    expect(await Effect.runPromise(store.loadAll)).toEqual([]);
  });

  it("fails jobs enqueued under a different identity", async () => {
    const store = makeStore();
    const rejecting = stubTransport([], { accept: false });

    const receipt = await runOutbox(
      outboxLayer(alice, store, rejecting),
      Effect.gen(function* () {
        const outbox = yield* Outbox;
        return yield* outbox.enqueue(
          textOp("stranded"),
          OutboxRef.make("row-1"),
        );
      }),
    );

    const result = await runOutbox(
      outboxLayer(bob, store, rejecting),
      Effect.gen(function* () {
        const outbox = yield* Outbox;
        return yield* Stream.runHead(outbox.results);
      }),
    );

    expect(Option.getOrThrow(result)).toEqual(
      expect.objectContaining({
        _tag: "OutboxJobFailed",
        jobId: receipt.jobId,
        ref: "row-1",
        reason: "identity-changed",
      }),
    );
  });
});
