import * as L from "@linky-fit/linkshu";
import { decodeNsec } from "@linky-fit/linkstr";
import { bytesToHex } from "@noble/hashes/utils.js";
import { Context, Effect, Exit, Layer, Schema, Scope } from "effect";
import { Atom } from "effect/reactivity";
import { linkshuAppInspector } from "../../inspector/linkshuInspector";
import { resolveLinkshuSeed } from "../../lib/resolveLinkshuSeed";
import { platformAtom } from "../platform";
import { sessionAtom, sessionSecrets } from "../session/session";
import { walletRepositoryAtom } from "../session/store";
import { WalletOpQueue, walletOpsAtom } from "../wallet/opQueue";
export class LinkshuNotConfigured extends Schema.TaggedError<LinkshuNotConfigured>()(
  "LinkshuNotConfigured",
  {},
) {}
export const linkshuSeedAtom = Atom.keepAlive(
  Atom.make((get) => {
    const session = get.once(sessionAtom);
    if (session._tag !== "SignedIn")
      return Effect.fail(new LinkshuNotConfigured());
    const { secrets, wallet } = get.once(platformAtom);
    return Effect.suspend(() => {
      wallet.prepareStorage?.();
      return Effect.promise(() => resolveLinkshuSeed(session, secrets));
    }).pipe(
      Effect.flatMap((s) =>
        s === null
          ? Effect.fail(new LinkshuNotConfigured())
          : Effect.succeed(s),
      ),
      Effect.tapDefect((d) =>
        Effect.sync(() => console.warn("[linky] linkshu seed failed", d)),
      ),
    );
  }),
);
export class WalletScope extends Context.Service<WalletScope, Scope.Scope>()(
  "linky/WalletScope",
) {
  static readonly layer = Layer.effect(
    WalletScope,
    Effect.acquireRelease(Scope.make(), (s) => Scope.close(s, Exit.void)),
  );
}
export const nostrKeyOptionsOf = (nsec: string | null) => {
  const key = nsec ? decodeNsec(nsec) : null;
  if (key === null) return { lockingOptions: {}, unlockOptions: {} };
  const hex = bytesToHex(key);
  return {
    lockingOptions: { lockingKey: L.QuoteLockingKey.make(hex) },
    unlockOptions: { unlockingKey: L.P2pkUnlockingKey.make(hex) },
  };
};
export class NostrKeyOptions extends Context.Service<
  NostrKeyOptions,
  ReturnType<typeof nostrKeyOptionsOf>
>()("linky/NostrKeyOptions") {
  static readonly layer = (nsec: string | null) =>
    Layer.succeed(NostrKeyOptions, nostrKeyOptionsOf(nsec));
}
export type LinkshuEnv =
  | L.LinkshuServices
  | WalletScope
  | NostrKeyOptions
  | WalletOpQueue;
export const linkshuRuntimeAtom = Atom.keepAlive(
  Atom.runtime((get) =>
    Layer.unwrap(
      Effect.gen(function* () {
        const bip39Seed = yield* get.result(linkshuSeedAtom);
        const wallet = yield* get.result(walletRepositoryAtom);
        const services = L.linkshuServices({
          bip39Seed,
          keyValueStore: get.once(platformAtom).wallet.keyValueStore,
          proofStore: wallet.proofStore,
          operationStore: wallet.operationStore,
        }).pipe(Layer.provideMerge(linkshuAppInspector));
        // Built over services so WalletScope closes before services shut down.
        return Layer.fresh(
          Layer.mergeAll(
            WalletScope.layer,
            NostrKeyOptions.layer(
              sessionSecrets(get.once(sessionAtom))?.nsec ?? null,
            ),
            Layer.succeed(WalletOpQueue, get.once(walletOpsAtom)),
          ).pipe(Layer.provideMerge(services)),
        );
      }),
    ),
  ),
);
