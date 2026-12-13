import { OutputData } from "@cashu/cashu-ts";
import type { MintUrl } from "@linky-fit/linkshu";
import { cashuProofIdFor } from "@linky-fit/linksync";
import type { Page } from "@playwright/test";
import { Schema as S } from "effect";
import {
  DEFAULT_HEAVY_ACCOUNT,
  scaleAccountHistory,
  type AccountHistory,
  type AccountHistoryCounts,
} from "@linky-fit/linky-core/e2e/seedAccountHistory";
import { loadMintWallet } from "../../../../packages/linkshu/tests/integration/helpers";

const Keysets = S.Struct({
  keysets: S.Array(
    S.Struct({
      id: S.String,
      unit: S.optional(S.String),
      active: S.optional(S.Boolean),
    }),
  ),
});
const RowS = S.Struct({
  at: S.Number,
  channel: S.String,
  tag: S.String,
  payload: S.Unknown,
});
const SlowW = S.Struct({
  tables: S.Array(S.String),
  rows: S.Number,
  durationMs: S.Number,
});
export type InspectorRow = typeof RowS.Type;
export type SlowWriteEvent = { readonly at: number } & typeof SlowW.Type;
export type ProofFixture = Awaited<ReturnType<typeof mintProofs>>[number];

export const inspectorRowsSince = async (
  p: Page,
  f: { readonly channel: string; readonly tag: string },
  sinceMs = 0,
) =>
  S.decodeUnknownSync(S.Array(RowS))(
    await p.evaluate((x) => window.__linkyE2E!.inspectorRows(x), f),
  ).filter((r) => r.at >= sinceMs);
export const readSlowWritesSince = async (p: Page, sinceMs: number) =>
  (
    await inspectorRowsSince(
      p,
      { channel: "evolu.sync", tag: "WriteSlow" },
      sinceMs,
    )
  ).map((r) => ({
    at: r.at,
    ...S.decodeUnknownSync(SlowW)(r.payload),
  }));
export const readStallsSince = async (p: Page, sinceMs: number) => {
  const [js, db] = await Promise.all([
    inspectorRowsSince(p, { channel: "app.log", tag: "perf.jsStall" }, sinceMs),
    inspectorRowsSince(p, { channel: "evolu.sync", tag: "ReadSlow" }, sinceMs),
  ]);
  return { jsStalls: js.length, slowReads: db.length };
};
export const fetchActiveSatKeysetId = async (mint: string) => {
  const res = await fetch(`${mint}/v1/keysets`);
  if (!res.ok) throw new Error(`keysets failed: ${res.status}`);
  const { keysets } = S.decodeUnknownSync(Keysets)(await res.json());
  const ks =
    keysets.find((k) => k.active !== false && k.unit === "sat") ??
    keysets.find((k) => k.active !== false) ??
    keysets[0];
  if (!ks) throw new Error(`no keysets at ${mint}`);
  return ks.id;
};
export const mintProofs = async (
  mint: MintUrl,
  amounts: ReadonlyArray<number>,
) => {
  const w = await loadMintWallet(mint);
  const out = [];
  for (let i = 0; i < amounts.length; i += 96) {
    const batch = amounts.slice(i, i + 96);
    const total = batch.reduce((s, a) => s + a, 0);
    const data = OutputData.createRandomData(
      total,
      w.keyChain.getKeyset(),
      batch,
    );
    const ps = await w.mintProofsBolt11(
      total,
      await w.createMintQuoteBolt11(total),
      undefined,
      { type: "custom", data },
    );
    for (const p of ps)
      out.push({
        id: cashuProofIdFor(p.secret),
        mint: String(mint),
        unit: "sat",
        keysetId: p.id,
        amount: p.amount.toNumber(),
        secret: p.secret,
        c: p.C,
        dleq: p.dleq === undefined ? null : JSON.stringify(p.dleq),
      });
  }
  return out;
};
export const seedHeavyAccount = async (
  p: Page,
  o: {
    readonly mintUrl: string;
    readonly keysetId?: string;
    readonly counts?: AccountHistoryCounts;
    readonly scale?: number;
  },
) => {
  const history: AccountHistory = {
    mint: o.mintUrl,
    keysetId: o.keysetId ?? (await fetchActiveSatKeysetId(o.mintUrl)),
    ...scaleAccountHistory(o.counts ?? DEFAULT_HEAVY_ACCOUNT, o.scale ?? 1),
  };
  return p.evaluate((h) => window.__linkyE2E!.seedAccountHistory(h), history);
};
