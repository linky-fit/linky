import type { GetInfoResponse } from "@cashu/cashu-ts";
import { Context, Effect, Layer, Predicate } from "effect";
import { MintInUse } from "../domain/errors";
import type { MintRejected, MintUnreachable } from "../domain/errors";
import type { MintUrl } from "../domain/primitives";
import { Inspector } from "../inspector/Inspector";
import { inspectOperation } from "../internal/operations";
import { KeyValueStore } from "../ports/KeyValueStore";
import { OperationStore } from "../ports/OperationStore";
import { ProofStore } from "../ports/ProofStore";
import { findMintInfoIconValue, isTestMintUrl } from "./icons";
import { MintInfo, type MintProfile } from "./domain";
import { collectKnownMints } from "./internal/knownMints";
import { supportsP2pk } from "./internal/nutSupport";
import { boundKeysetInputFeePpk } from "./internal/keysetFees";
import { seenMintKey, WalletInstances } from "./internal/WalletInstances";
import type { LoadedWallet } from "./internal/WalletInstances";
import { sat } from "../internal/units";

const nullableString = (value: unknown): string | null =>
  typeof value === "string" ? value.trim() || null : null;

const mintProfile = (
  wallet: LoadedWallet,
  raw: GetInfoResponse,
): MintProfile => {
  const units = new Set(
    wallet.keyChain
      .getKeysets()
      .filter((k) => k.isActive)
      .map((k) => k.unit),
  );
  const nuts: number[] = [];
  for (const [key, config] of Object.entries<unknown>(raw.nuts ?? {})) {
    if (
      !/^\d+$/.test(key) ||
      !Number.isSafeInteger(Number(key)) ||
      !Predicate.isObject(config) ||
      config.disabled === true ||
      config.supported === false
    )
      continue;
    nuts.push(Number(key));
    if (Array.isArray(config.methods)) {
      for (const method of config.methods) {
        const unit = Predicate.isObject(method) && nullableString(method.unit);
        if (unit) units.add(unit);
      }
    }
  }
  return {
    message: nullableString(raw.motd),
    description: nullableString(raw.description),
    longDescription: nullableString(raw.description_long),
    version: nullableString(raw.version),
    contacts: Array.isArray(raw.contact)
      ? raw.contact.flatMap((contact) => {
          const method = nullableString(contact?.method);
          const info = nullableString(contact?.info);
          return method && info ? [{ method, info }] : [];
        })
      : [],
    nuts: [...new Set(nuts)].sort((a, b) => a - b),
    units: [...units],
  };
};

const buildMintInfo = (mint: MintUrl, wallet: LoadedWallet): MintInfo => {
  const published = wallet.getMintInfo();
  const raw = published.cache;
  const advertisedInfo = JSON.stringify(raw).toLowerCase();
  return new MintInfo({
    url: mint,
    name: nullableString(raw.name),
    profile: mintProfile(wallet, raw),
    inputFeePpk: boundKeysetInputFeePpk(wallet),
    supportsMpp: published.isSupported(15).supported,
    supportsP2pk: supportsP2pk(wallet),
    isFakeLightning:
      isTestMintUrl(mint) ||
      advertisedInfo.includes("fakewallet") ||
      advertisedInfo.includes(
        "all your lightning invoices will always be marked paid",
      ),
    iconUrl: (() => {
      const icon = findMintInfoIconValue(raw, new Set());
      if (!icon) return null;
      try {
        return new URL(icon, mint).toString();
      } catch {
        return null;
      }
    })(),
  });
};

/**
 * Mint knowledge. Also the home of the package's single wallet-instance
 * cache (one loaded cashu-ts wallet per mint+unit, shared by every
 * vertical) — that cache is internal and never part of this interface,
 * because raw cashu-ts types do not cross the public boundary.
 */
export class Mints extends Context.Service<Mints>()("linkshu/Mints", {
  make: Effect.gen(function* () {
    const kv = yield* KeyValueStore;
    const proofStore = yield* ProofStore;
    const operationStore = yield* OperationStore;
    const instances = yield* WalletInstances;
    const inspector = yield* Inspector.orNoop;

    /** Fetch and normalize the mint's published info and keyset fees. */
    const info = (
      mint: MintUrl,
    ): Effect.Effect<MintInfo, MintUnreachable | MintRejected> =>
      instances.get(mint, sat).pipe(
        Effect.map((wallet) => buildMintInfo(mint, wallet)),
        inspectOperation(inspector, "mints.info", { mint }),
      );

    /**
     * `info` from a fresh load that bypasses the wallet cache and leaves the
     * mint out of `knownMints`, for mints the user only looks at.
     */
    const fetchInfo = (
      mint: MintUrl,
    ): Effect.Effect<MintInfo, MintUnreachable | MintRejected> =>
      instances.loadFresh(mint, sat).pipe(
        Effect.map((wallet) => buildMintInfo(mint, wallet)),
        inspectOperation(inspector, "mints.fetchInfo", { mint }),
      );

    /** Every mint the wallet has state for: unspent proofs, operations and seen mints. */
    const knownMints: Effect.Effect<ReadonlyArray<MintUrl>> = collectKnownMints(
      kv,
      proofStore,
      operationStore,
    );

    const addKnownMint = (mint: MintUrl): Effect.Effect<void> =>
      kv
        .set(seenMintKey(mint), mint)
        .pipe(inspectOperation(inspector, "mints.addKnownMint", { mint }));

    /** Unspent proofs and pending deferred receives naming the mint. */
    const usesOf = (mint: MintUrl) =>
      Effect.all({
        proofCount: Effect.map(
          proofStore.loadUnspent,
          (proofs) => proofs.filter((proof) => proof.mint === mint).length,
        ),
        deferredReceiveCount: Effect.map(
          operationStore.loadAll,
          (operations) =>
            operations.filter(
              (operation) =>
                operation.mint === mint &&
                operation.kind === "deferredReceive" &&
                operation.status === "pending",
            ).length,
        ),
      });

    const removeKnownMint = (mint: MintUrl): Effect.Effect<void, MintInUse> =>
      Effect.flatMap(usesOf(mint), (uses) =>
        uses.proofCount > 0 || uses.deferredReceiveCount > 0
          ? Effect.fail(new MintInUse({ mint, ...uses }))
          : kv.remove(seenMintKey(mint)),
      ).pipe(inspectOperation(inspector, "mints.removeKnownMint", { mint }));

    return {
      info,
      fetchInfo,
      knownMints,
      addKnownMint,
      removeKnownMint,
    } as const;
  }),
}) {
  static readonly layerWithoutDependencies = Layer.effect(this, this.make);
  static readonly layer = this.layerWithoutDependencies.pipe(
    Layer.provide(WalletInstances.layer),
  );
}
