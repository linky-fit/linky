import { OutputData, type Proof } from "@cashu/cashu-ts";
import type { MintUrl } from "@linky-fit/linkshu";
import { cashuProofIdFor } from "@linky-fit/linksync";
import type { Page } from "@playwright/test";
import { Schema } from "effect";
import {
  DEFAULT_HEAVY_ACCOUNT,
  scaleAccountHistory,
  type AccountHistory,
  type AccountHistoryCounts,
  type SeededAccountSummary,
} from "@linky-fit/linky-core/e2e/seedAccountHistory";
import { loadMintWallet } from "../../../../packages/linkshu/tests/integration/helpers";

const KeysetsResponse = Schema.Struct({
  keysets: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      unit: Schema.optional(Schema.String),
      active: Schema.optional(Schema.Boolean),
    }),
  ),
});

const InspectorRow = Schema.Struct({
  at: Schema.Number,
  channel: Schema.String,
  tag: Schema.String,
  payload: Schema.Unknown,
});
export type InspectorRow = typeof InspectorRow.Type;

/** The page's inspector rows of one channel and tag recorded at or after `sinceMs`. */
export const inspectorRowsSince = async (
  page: Page,
  { channel, tag }: { readonly channel: string; readonly tag: string },
  sinceMs = 0,
): Promise<ReadonlyArray<InspectorRow>> => {
  const raw = await page.evaluate(
    (filter) => {
      if (!window.__linkyE2E) throw new Error("test hooks missing");
      return window.__linkyE2E.inspectorRows(filter);
    },
    { channel, tag },
  );
  return Schema.decodeUnknownSync(Schema.Array(InspectorRow))(raw).filter(
    (row) => row.at >= sinceMs,
  );
};

export interface SlowWriteEvent {
  readonly at: number;
  readonly tables: ReadonlyArray<string>;
  readonly rows: number;
  readonly durationMs: number;
}

const SlowWritePayload = Schema.Struct({
  tables: Schema.Array(Schema.String),
  rows: Schema.Number,
  durationMs: Schema.Number,
});

/** `evolu.sync WriteSlow` inspector events recorded at or after `sinceMs`. */
export const readSlowWritesSince = async (
  page: Page,
  sinceMs: number,
): Promise<ReadonlyArray<SlowWriteEvent>> =>
  (
    await inspectorRowsSince(
      page,
      { channel: "evolu.sync", tag: "WriteSlow" },
      sinceMs,
    )
  ).map((row) => ({
    at: row.at,
    ...Schema.decodeUnknownSync(SlowWritePayload)(row.payload),
  }));

/** Counts of the stall signals since `sinceMs`: JS thread stalls and slow Evolu reads. */
export const readStallsSince = async (page: Page, sinceMs: number) => {
  const [jsStalls, slowReads] = await Promise.all([
    inspectorRowsSince(
      page,
      { channel: "app.log", tag: "perf.jsStall" },
      sinceMs,
    ),
    inspectorRowsSince(
      page,
      { channel: "evolu.sync", tag: "ReadSlow" },
      sinceMs,
    ),
  ]);
  return { jsStalls: jsStalls.length, slowReads: slowReads.length };
};

/** Active `sat` keyset id from a mint's NUT-02 `/v1/keysets` endpoint. */
export const fetchActiveSatKeysetId = async (
  mintUrl: string,
): Promise<string> => {
  const response = await fetch(`${mintUrl}/v1/keysets`);
  if (!response.ok) {
    throw new Error(`mint keysets request failed with ${response.status}`);
  }
  const { keysets } = Schema.decodeUnknownSync(KeysetsResponse)(
    await response.json(),
  );
  const preferred =
    keysets.find((ks) => ks.active !== false && ks.unit === "sat") ??
    keysets.find((ks) => ks.active !== false) ??
    keysets[0];
  if (!preferred) throw new Error(`mint ${mintUrl} returned no keysets`);
  return preferred.id;
};

/** A `cashuProof` row without its owner, state and operation. */
export interface ProofFixture {
  readonly id: string;
  readonly mint: string;
  readonly unit: string;
  readonly keysetId: string;
  readonly amount: number;
  readonly secret: string;
  readonly c: string;
  readonly dleq: string | null;
}

const fixtureOf = (mintUrl: string, proof: Proof): ProofFixture => ({
  id: cashuProofIdFor(proof.secret),
  mint: mintUrl,
  unit: "sat",
  keysetId: proof.id,
  amount: proof.amount.toNumber(),
  secret: proof.secret,
  c: proof.C,
  dleq: proof.dleq === undefined ? null : JSON.stringify(proof.dleq),
});

/** Real proofs of the mint with exactly these amounts. */
export const mintProofs = async (
  mintUrl: MintUrl,
  amounts: ReadonlyArray<number>,
): Promise<ReadonlyArray<ProofFixture>> => {
  const wallet = await loadMintWallet(mintUrl);
  const proofs: ProofFixture[] = [];
  for (let i = 0; i < amounts.length; i += 96) {
    const batch = amounts.slice(i, i + 96);
    const total = batch.reduce((sum, amount) => sum + amount, 0);
    const quote = await wallet.createMintQuoteBolt11(total);
    const data = OutputData.createRandomData(
      total,
      wallet.keyChain.getKeyset(),
      batch,
    );
    const minted = await wallet.mintProofsBolt11(total, quote, undefined, {
      type: "custom",
      data,
    });
    proofs.push(...minted.map((proof) => fixtureOf(mintUrl, proof)));
  }
  return proofs;
};

export interface SeedHeavyAccountOptions {
  readonly mintUrl: string;
  readonly keysetId?: string;
  readonly counts?: AccountHistoryCounts;
  readonly scale?: number;
}

/** Populates a browser page's Evolu database with a heavy multi-shard history. */
export const seedHeavyAccount = async (
  page: Page,
  {
    mintUrl,
    keysetId,
    counts = DEFAULT_HEAVY_ACCOUNT,
    scale = 1,
  }: SeedHeavyAccountOptions,
): Promise<SeededAccountSummary> => {
  const history: AccountHistory = {
    mint: mintUrl,
    keysetId: keysetId ?? (await fetchActiveSatKeysetId(mintUrl)),
    ...scaleAccountHistory(counts, scale),
  };
  return page.evaluate(async (history) => {
    if (!window.__linkyE2E) throw new Error("test hooks missing");
    return window.__linkyE2E.seedAccountHistory(history);
  }, history);
};
