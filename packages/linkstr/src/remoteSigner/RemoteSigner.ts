import { bytesToHex, randomBytes } from "@noble/hashes/utils.js";
import { Context, Deferred, Duration, Effect, Layer, Queue } from "effect";
import type { Filter } from "nostr-tools";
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
  decodeSignerRpc,
  encodeBunkerUri,
  encodeSignerResponse,
  newSignerConnectionId,
  parseClientMetadata,
  parseSignerRequest,
  performSignerRequest,
  signerConnectionKeys,
  type SignerRpc,
} from "./codec";
import type {
  AuthorizeSignerRequest,
  SignerConnection,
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

      /** RPCs addressed to `signer`, each event once; `live` completes when the relays listen. */
      const openRpcFeed = (
        signer: LinkstrIdentityService,
        relays: ReadonlyArray<RelayUrl>,
        from: Pick<Filter, "authors">,
      ) =>
        Effect.gen(function* () {
          const rpcs = yield* Effect.acquireRelease(
            Queue.unbounded<SignerRpc>(),
            Queue.shutdown,
          );
          const seen = new Set<string>();
          const onEvent = (raw: unknown) => {
            const rpc = decodeSignerRpc(signer, raw);
            if (rpc === null || seen.has(rpc.eventId)) return;
            seen.add(rpc.eventId);
            const [oldest] = seen;
            if (seen.size > MAX_SEEN_EVENTS && oldest) seen.delete(oldest);
            Queue.offerUnsafe(rpcs, rpc);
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
          return { rpcs, live };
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
        authorize: AuthorizeSignerRequest,
      ): Effect.Effect<NostrConnectRpcResponse> =>
        Effect.gen(function* () {
          const refuse = (error: string) => ({ id: rpc.id, error });
          const parsed = parseSignerRequest(rpc, yield* nowSeconds);
          if (parsed._tag === "Failure") return refuse(parsed.failure);
          const request: SignerRequest = parsed.success;
          const refusal = signerRefusal(request);
          if (refusal !== null) return refuse(refusal);
          const allowed = yield* Effect.tryPromise(() =>
            authorize(request),
          ).pipe(Effect.orElseSucceed(() => false));
          if (!allowed) return refuse("rejected by the user");
          return yield* Effect.try(() => {
            const result = performSignerRequest(identity, request);
            return DECRYPTS.has(request.method) && carriesEcash(result)
              ? refuse("the message carries ecash")
              : { id: rpc.id, result };
          }).pipe(Effect.orElseSucceed(() => refuse("invalid payload")));
        });

      const answer = (
        rpc: SignerRpc,
        identity: LinkstrIdentityService,
        authorize: AuthorizeSignerRequest,
      ): Effect.Effect<NostrConnectRpcResponse> => {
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
            return withIdentityKey(rpc, identity, authorize);
        }
      };

      /** Answers `connection`'s client, starting with `first`, until it logs out. */
      const answerClient = (
        rpcs: Queue.Dequeue<SignerRpc>,
        signer: LinkstrIdentityService,
        identity: LinkstrIdentityService,
        connection: SignerConnection,
        authorize: AuthorizeSignerRequest,
        first?: SignerRpc,
      ) =>
        Effect.gen(function* () {
          const handle = (rpc: SignerRpc) =>
            Effect.gen(function* () {
              const response = yield* answer(rpc, identity, authorize);
              const { delivered, eventId } = yield* respond(
                signer,
                connection,
                response,
              );
              return {
                result: {
                  delivered,
                  error: "error" in response ? response.error : null,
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
              const rpc = yield* Queue.take(rpcs);
              if (rpc.client !== connection.clientPubkey) continue;
              if (rpc.method === "logout") return rpc;
              yield* Effect.forkScoped(handle(rpc));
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
          const { rpcs, live } = yield* openRpcFeed(signer, connection.relays, {
            authors: [connection.clientPubkey],
          });
          if (greeting !== undefined) {
            // Forked: a dead relay must hold up neither the requests nor the news that another took the answer.
            yield* live.pipe(
              Effect.andThen(
                greet(signer, connection, greeting.secret, greeting.onSent),
              ),
              Effect.forkScoped,
            );
          }
          yield* answerClient(rpcs, signer, identity, connection, authorize);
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
          const { rpcs } = yield* openRpcFeed(signer, relays, {});
          while (true) {
            const rpc = yield* Queue.take(rpcs);
            if (rpc.method !== "connect" || rpc.params[1] !== secret) continue;
            const connection = { id, relays, clientPubkey: rpc.client };
            const metadata = parseClientMetadata(rpc.params);
            if (onPaired({ connection, metadata }))
              return yield* answerClient(
                rpcs,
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
