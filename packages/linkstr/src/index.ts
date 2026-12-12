import { Effect, Layer } from "effect";
import type { NostrSecretKey, RelayUrl } from "./domain";
import * as NC from "./nostrConnect";
import * as P from "./plain";
import * as Svc from "./services";
import * as W from "./wraps";

export * from "./diagnostics";
export * from "./domain";
export * from "./httpAuth";
export {
  SignedPlainEvent,
  type PlainEventTemplate,
  type StringStorage,
} from "./internal/plainEvent";
export * from "./nostrConnect";
export * from "./plain";
export * from "./push";
export * from "./services";
export * from "./wraps";

export interface LinkstrServicesConfig {
  readonly secretKey: NostrSecretKey;
  readonly readRelays: ReadonlyArray<RelayUrl>;
  readonly writeRelays: ReadonlyArray<RelayUrl>;
  readonly transport: Layer.Layer<Svc.NostrTransport>;
  readonly outboxStore?: Layer.Layer<W.OutboxStore> | undefined;
  readonly inboxCursorStore?: Layer.Layer<W.InboxCursorStore> | undefined;
  readonly handledWrapStore?: Layer.Layer<W.HandledWrapStore> | undefined;
}
export const linkstrServices = (c: LinkstrServicesConfig) =>
  Layer.mergeAll(
    P.AppData.layer,
    W.AppMessages.layer,
    W.BankOffers.layer,
    W.Chat.layer,
    W.Outbox.layer.pipe(
      Layer.provide([
        W.Chat.layer,
        W.Reactions.layer,
        W.AppMessages.layer,
        c.outboxStore ?? W.OutboxStore.inMemory,
      ]),
    ),
    W.PaymentNotices.layer,
    W.Reactions.layer,
    W.SeenReceipts.layer,
    W.WrapInbox.layer.pipe(
      Layer.provide(c.inboxCursorStore ?? W.InboxCursorStore.inMemory),
      Layer.provide(c.handledWrapStore ?? Layer.empty),
    ),
    P.Profiles.layer,
    P.ProfileWatch.layer,
    P.Listings.layer,
    P.RelayLists.layer,
    P.MuteList.layer,
    NC.NostrConnect.layer,
    NC.NostrConnectClient.layer,
  ).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Svc.LinkstrIdentity.fromSecretKey(c.secretKey),
        Svc.RelayPolicy.fixed({
          readRelays: c.readRelays,
          writeRelays: c.writeRelays,
        }),
        c.transport,
      ),
    ),
  );
export type LinkstrServices = Layer.Success<ReturnType<typeof linkstrServices>>;
export interface LinkstrHeadlessConfig extends Omit<
  LinkstrServicesConfig,
  "writeRelays" | "transport"
> {
  readonly allowInsecureLocalhost?: boolean | undefined;
  readonly writeRelays?: ReadonlyArray<RelayUrl> | undefined;
  readonly transport?: Layer.Layer<Svc.NostrTransport> | undefined;
}
export const runLinkstr = <A, E>(
  c: LinkstrHeadlessConfig,
  effect: Effect.Effect<A, E, LinkstrServices>,
): Promise<A> =>
  Effect.runPromise(
    Effect.provide(
      effect,
      linkstrServices({
        ...c,
        writeRelays: c.writeRelays ?? [],
        transport:
          c.transport ??
          Svc.makeNostrTransportSimplePool({
            allowInsecureLocalhost: c.allowInsecureLocalhost,
          }),
      }),
    ),
  );
