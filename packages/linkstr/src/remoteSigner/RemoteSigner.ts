import { bytesToHex, randomBytes } from "@noble/hashes/utils.js";
import { Context, Deferred, Duration, Effect, Layer, Queue } from "effect";
import type { Event as NostrToolsEvent, Filter } from "nostr-tools";
import type { RelayUrl } from "../domain/primitives";
import { Inspector } from "../inspector/Inspector";
import { inspectPlainOperation } from "../internal/inspectPlainOperation";
import { resubscribeForever } from "../internal/resubscribe";
import { nowSeconds } from "../internal/time";
import {
  NOSTR_CONNECT_KIND,
  type NostrConnectRpcResponse,
} from "../nostrConnect/codec";
import {
  LinkstrIdentity,
  type LinkstrIdentityService,
} from "../services/LinkstrIdentity";
import { NostrTransport } from "../services/NostrTransport";
import {
  decodeSignerResponse,
  decodeSignerRpc,
  encodeBunkerUri,
  encodeSignerResponse,
  newSignerConnectionId,
  parseClientMetadata,
  parseSignerRequest,
  performSignerRequest,
  signerConnectionKeys,
  type SignerAnswered,
  type SignerRpc,
} from "./codec";
import type {
  AuthorizeSignerRequest,
  SignerConnection,
  SignerDecision,
  SignerPairing,
  SignerPairingOptions,
  SignerRequest,
  SignerServeOptions,
} from "./domain";
import { carriesEcash, signerRefusal } from "./policy";

const SUBSCRIBE_WAIT = Duration.seconds(3);
const RESUBSCRIBE_DELAY = Duration.seconds(5);
/** Lets a request sent while the app was coming back still be answered. */
const SINCE_MARGIN_SECONDS = 60;
const MAX_SEEN_EVENTS = 1_000;
/** How much later than its answer a request may still come, over a slower relay. */
const ANSWER_MEMORY = Duration.seconds(10);
const DECRYPTS: ReadonlySet<string> = new Set([
  "nip04_decrypt",
  "nip44_decrypt",
]);

/**
 * The signer side of NIP-46 for clients that stay connected: the app stores
 * each connection and serves it while it runs. `NostrConnect` is the separate
 * one-shot site login.
 */
export class RemoteSigner extends Context.Service<RemoteSigner>()(
  "linkstr/RemoteSigner",
  {
    make: Effect.gen(function* () {
      const signingIdentity = yield* LinkstrIdentity;
      const transport = yield* NostrTransport;
      const inspector = yield* Inspector.orNoop;

      const localIdentity: Effect.Effect<LinkstrIdentityService> =
        "secretKey" in signingIdentity
          ? Effect.succeed(signingIdentity)
          : Effect.die(new Error("RemoteSigner needs a local key"));

      /**
       * RPCs addressed to `signer` and the responses it authored on any
       * device, each event once; `live` completes when the relays listen.
       */
      const openFeed = (
        signer: LinkstrIdentityService,
        relays: ReadonlyArray<RelayUrl>,
        from: Pick<Filter, "authors">,
      ) =>
        Effect.gen(function* () {
          const messages = yield* Effect.acquireRelease(
            Queue.unbounded<SignerRpc | SignerAnswered>(),
            Queue.shutdown,
          );
          const seen = new Set<string>();
          const onEvent = (event: NostrToolsEvent) => {
            const message =
              event.pubkey === signer.pubkey
                ? decodeSignerResponse(signer, event)
                : decodeSignerRpc(signer, event);
            if (message === null || seen.has(message.eventId)) return;
            seen.add(message.eventId);
            const [oldest] = seen;
            if (seen.size > MAX_SEEN_EVENTS && oldest) seen.delete(oldest);
            Queue.offerUnsafe(messages, message);
          };
          const ready = yield* Effect.forEach(relays, (relay) =>
            Effect.gen(function* () {
              const listening = yield* Deferred.make<void>();
              const attempt = Effect.flatMap(nowSeconds, (now) =>
                transport.subscribe(
                  relay,
                  [
                    {
                      ...from,
                      kinds: [NOSTR_CONNECT_KIND],
                      "#p": [signer.pubkey],
                      since: now - SINCE_MARGIN_SECONDS,
                    },
                    {
                      kinds: [NOSTR_CONNECT_KIND],
                      authors: [signer.pubkey],
                      since: now - SINCE_MARGIN_SECONDS,
                    },
                  ],
                  onEvent,
                  {
                    onEose: () => Deferred.doneUnsafe(listening, Effect.void),
                  },
                ),
              );
              yield* Effect.forkScoped(
                resubscribeForever(transport, attempt, RESUBSCRIBE_DELAY),
              );
              return Deferred.await(listening);
            }),
          );
          const live = Effect.all(ready, { concurrency: "unbounded" }).pipe(
            Effect.timeoutOption(SUBSCRIBE_WAIT),
          );
          return { messages, live };
        });

      const respond = (
        signer: LinkstrIdentityService,
        { clientPubkey, relays }: Omit<SignerConnection, "id">,
        response: NostrConnectRpcResponse,
      ) =>
        Effect.gen(function* () {
          const event = encodeSignerResponse(
            signer,
            clientPubkey,
            response,
            yield* nowSeconds,
          );
          const results = yield* transport.publish(relays, event);
          return {
            eventId: event.id,
            delivered: results.some(({ accepted }) => accepted),
          };
        });

      /** Sends the secret of a `nostrconnect://` link; `onSent` hears once, at the first relay that takes it. */
      const greet = (
        signer: LinkstrIdentityService,
        { clientPubkey, relays }: SignerConnection,
        secret: string,
        onSent: (delivered: boolean) => void,
      ) =>
        Effect.gen(function* () {
          const event = encodeSignerResponse(
            signer,
            clientPubkey,
            { id: newSignerConnectionId(), result: secret },
            yield* nowSeconds,
          );
          let sent = false;
          yield* Effect.forEach(
            relays,
            (relay) =>
              Effect.map(transport.publish([relay], event), ([result]) => {
                if (sent || !result?.accepted) return;
                sent = true;
                onSent(true);
              }),
            { concurrency: "unbounded" },
          );
          if (!sent) onSent(false);
        });

      const withIdentityKey = (
        rpc: SignerRpc,
        identity: LinkstrIdentityService,
        decide: (request: SignerRequest) => Effect.Effect<SignerDecision>,
      ): Effect.Effect<NostrConnectRpcResponse | null> =>
        Effect.gen(function* () {
          const refuse = (error: string) => ({ id: rpc.id, error });
          const parsed = parseSignerRequest(rpc, yield* nowSeconds);
          if (parsed._tag === "Failure") return refuse(parsed.failure);
          const request: SignerRequest = parsed.success;
          const refusal = signerRefusal(request);
          if (refusal !== null) return refuse(refusal);
          const decision = yield* decide(request);
          if (decision === "ignore") return null;
          if (decision === "refuse") return refuse("rejected by the user");
          return yield* Effect.try(() => {
            const result = performSignerRequest(identity, request);
            return DECRYPTS.has(request.method) && carriesEcash(result)
              ? refuse("the message carries ecash")
              : { id: rpc.id, result };
          }).pipe(Effect.orElseSucceed(() => refuse("invalid payload")));
        });

      /** Null when the client is to hear nothing from this device. */
      const answer = (
        rpc: SignerRpc,
        identity: LinkstrIdentityService,
        decide: (request: SignerRequest) => Effect.Effect<SignerDecision>,
      ): Effect.Effect<NostrConnectRpcResponse | null> => {
        const reply = (result: string) =>
          Effect.succeed({ id: rpc.id, result });
        switch (rpc.method) {
          case "connect":
          case "logout":
            return reply("ack");
          case "ping":
            return reply("pong");
          case "get_public_key":
            return reply(identity.pubkey);
          case "switch_relays":
            // JSON for "keep the relays you have".
            return reply("null");
          default:
            return withIdentityKey(rpc, identity, decide);
        }
      };

      /** Answers `connection`'s client, starting with `first`, until it logs out. */
      const answerClient = (
        messages: Queue.Dequeue<SignerRpc | SignerAnswered>,
        signer: LinkstrIdentityService,
        identity: LinkstrIdentityService,
        connection: SignerConnection,
        authorize: AuthorizeSignerRequest,
        first?: SignerRpc,
      ) =>
        Effect.gen(function* () {
          const answers = new Map<string, Deferred.Deferred<void>>();
          /** Completes once any device answers the request, which may be before it arrives here. */
          const answerTo = (requestId: string) => {
            const known = answers.get(requestId);
            if (known !== undefined) return known;
            const pending = Deferred.makeUnsafe<void>();
            answers.set(requestId, pending);
            return pending;
          };
          const noteAnswer = (requestId: string) =>
            Effect.gen(function* () {
              const answered = answerTo(requestId);
              yield* Deferred.succeed(answered, undefined);
              yield* Effect.sleep(ANSWER_MEMORY);
              if (answers.get(requestId) === answered)
                answers.delete(requestId);
            });
          const decide = (
            requestId: string,
            request: SignerRequest,
          ): Effect.Effect<SignerDecision> =>
            Effect.raceFirst(
              Effect.as(Deferred.await(answerTo(requestId)), "ignore" as const),
              Effect.tryPromise((signal) => authorize(request, signal)).pipe(
                Effect.orElseSucceed(() => "ignore" as const),
              ),
            ).pipe(
              Effect.ensuring(Effect.sync(() => answers.delete(requestId))),
            );
          const handle = (rpc: SignerRpc) =>
            Effect.gen(function* () {
              const response = yield* answer(rpc, identity, (request) =>
                decide(rpc.id, request),
              );
              if (response === null)
                return {
                  result: { delivered: false, error: null, ignored: true },
                  eventIds: [],
                };
              const { delivered, eventId } = yield* respond(
                signer,
                connection,
                response,
              );
              return {
                result: {
                  delivered,
                  error: "error" in response ? response.error : null,
                  ignored: false,
                },
                eventIds: [eventId],
              };
            }).pipe(
              // Only the method: params and results are the user's private data.
              inspectPlainOperation(inspector, "remoteSigner.request", {
                clientPubkey: connection.clientPubkey,
                method: rpc.method,
              }),
            );
          // The scope ends with the logout, and with it every request still in progress.
          const logout = yield* Effect.gen(function* () {
            // Forked: a request waiting for the user must not hold up the others.
            if (first !== undefined) yield* Effect.forkScoped(handle(first));
            while (true) {
              const message = yield* Queue.take(messages);
              if (message.client !== connection.clientPubkey) continue;
              if (!("method" in message)) {
                yield* Effect.forkScoped(noteAnswer(message.id), {
                  startImmediately: true,
                });
                continue;
              }
              if (message.method === "logout") return message;
              yield* Effect.forkScoped(handle(message));
            }
          }).pipe(Effect.scoped);
          yield* handle(logout);
        });

      /** Answers one connected client until interrupted; completes when the client logs out. */
      const serve = ({
        authorize,
        connection,
        greeting,
      }: SignerServeOptions): Effect.Effect<void> =>
        Effect.gen(function* () {
          const identity = yield* localIdentity;
          const signer = signerConnectionKeys(identity, connection.id);
          const { messages, live } = yield* openFeed(
            signer,
            connection.relays,
            {
              authors: [connection.clientPubkey],
            },
          );
          if (greeting !== undefined) {
            // Forked: a dead relay must hold up neither the requests nor the news that another took the answer.
            yield* live.pipe(
              Effect.andThen(
                greet(signer, connection, greeting.secret, greeting.onSent),
              ),
              Effect.forkScoped,
            );
          }
          yield* answerClient(
            messages,
            signer,
            identity,
            connection,
            authorize,
          );
        }).pipe(Effect.scoped);

      const createPairing = (relays: ReadonlyArray<RelayUrl>) =>
        Effect.map(localIdentity, (identity) => {
          const pairing: SignerPairing = {
            id: newSignerConnectionId(),
            secret: bytesToHex(randomBytes(16)),
            relays,
          };
          const signer = signerConnectionKeys(identity, pairing.id);
          return { pairing, uri: encodeBunkerUri(signer.pubkey, pairing) };
        });

      /**
       * Connects the first client that presents the pairing's secret, ignoring
       * everyone else, then serves it like `serve`.
       */
      const servePairing = ({
        authorize,
        onPaired,
        pairing: { id, relays, secret },
      }: SignerPairingOptions): Effect.Effect<void> =>
        Effect.gen(function* () {
          const identity = yield* localIdentity;
          const signer = signerConnectionKeys(identity, id);
          const { messages } = yield* openFeed(signer, relays, {});
          while (true) {
            const rpc = yield* Queue.take(messages);
            if (!("method" in rpc)) continue;
            if (rpc.method !== "connect" || rpc.params[1] !== secret) continue;
            const connection = { id, relays, clientPubkey: rpc.client };
            const metadata = parseClientMetadata(rpc.params);
            const stored = yield* Effect.tryPromise(async () =>
              onPaired({ connection, metadata }),
            ).pipe(Effect.orElseSucceed(() => false));
            if (stored)
              return yield* answerClient(
                messages,
                signer,
                identity,
                connection,
                authorize,
                rpc,
              );
            yield* respond(signer, connection, {
              id: rpc.id,
              error: "the connection was refused",
            });
          }
        }).pipe(Effect.scoped);

      return { serve, createPairing, servePairing } as const;
    }),
  },
) {
  static readonly layer = Layer.effect(this, this.make);
}
