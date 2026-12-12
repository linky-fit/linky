import { Effect, Layer } from "effect";
import { Autoswap } from "./autoswap/Autoswap";
import type { Bip39Seed } from "./domain";
import { Envelope } from "./envelope/Envelope";
import { FeeProbe } from "./feeProbe/FeeProbe";
import { Inspector } from "./inspector/Inspector";
import { Melt } from "./melt/Melt";
import { Mints } from "./mint/Mints";
import * as P from "./ports";
import { Receive } from "./receive/Receive";
import { Restore } from "./restore/Restore";
import { Send } from "./send/Send";
import { Tokens } from "./token/Tokens";
import { Topup } from "./topup/Topup";
import { Validation } from "./validation/Validation";

export interface LinkshuServicesConfig {
  readonly bip39Seed: Bip39Seed;
  readonly keyValueStore?: Layer.Layer<P.KeyValueStore> | undefined;
  readonly proofStore?: Layer.Layer<P.ProofStore> | undefined;
  readonly operationStore?: Layer.Layer<P.OperationStore> | undefined;
}
export interface LinkshuHeadlessConfig extends LinkshuServicesConfig {
  readonly inspector?: Layer.Layer<Inspector> | undefined;
}
/** Assembles all wallet services over the configured ports (in-memory defaults when omitted). */
export const linkshuServices = (config: LinkshuServicesConfig) =>
  Layer.mergeAll(
    Tokens.layer,
    Receive.layer,
    Send.layer,
    Melt.layer,
    Validation.layer,
    Restore.layer,
    Topup.layer,
    Autoswap.layer,
    Envelope.layer,
    FeeProbe.layer,
    Mints.layer,
  ).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        P.CashuSeed.fromBytes(config.bip39Seed),
        config.keyValueStore ?? P.inMemoryKeyValueStore,
        config.proofStore ?? P.inMemoryProofStore,
        config.operationStore ?? P.inMemoryOperationStore,
      ),
    ),
  );
export type LinkshuServices = Layer.Success<ReturnType<typeof linkshuServices>>;
/** Promise-facing one-shot runner: builds services, runs `effect`, and tears down. */
export const runLinkshu = <A, E>(
  config: LinkshuHeadlessConfig,
  effect: Effect.Effect<A, E, LinkshuServices>,
): Promise<A> =>
  Effect.runPromise(
    // Outside the service layer so services read the inspector while building.
    Effect.provide(
      Effect.provide(effect, linkshuServices(config)),
      config.inspector ?? Inspector.disabled,
    ),
  );
