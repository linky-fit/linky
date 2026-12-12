import * as LSH from "@linky-fit/linkshu";
import { Option, Schema } from "effect";
import type { LocalMintInfoRow as Row } from "../types/appTypes";
import { JsonValue } from "../types/json";
import * as MU from "../utils/mint";
import { isRecord } from "../utils/unknown";
type RowLike = Partial<
  Pick<
    Row,
    "feesJson" | "id" | "infoJson" | "isDeleted" | "lastSeenAtSec" | "url"
  >
>;
export const isMintDeletedRow = (r: RowLike): boolean =>
  r.isDeleted === 1 || r.isDeleted === "1";
const seen = (r: RowLike) => (r.lastSeenAtSec ?? 0) || 0;
const has = (v: string | null | undefined) => Boolean((v ?? "").trim().length);
const cmp = (a: RowLike, b: RowLike) =>
  seen(a) - seen(b) ||
  Number(has(a.infoJson)) - Number(has(b.infoJson)) ||
  Number(has(a.feesJson)) - Number(has(b.feesJson));
export const getActiveMintInfoRows = (rows: Row[]): Row[] =>
  rows.filter((r) => !isMintDeletedRow(r)).sort((a, b) => seen(b) - seen(a));
export const getMintInfoDedupedRows = (
  rows: Row[],
  defUrl: string | null,
  mainUrl: string,
): { canonicalUrl: string; row: Row }[] => {
  const best = new Map<string, Row>();
  for (const r of rows) {
    const k = MU.normalizeMintUrl(r.url ?? "");
    if (!k) continue;
    const p = best.get(k);
    if (!p || cmp(r, p) > 0) best.set(k, r);
  }
  const main = MU.normalizeMintUrl(defUrl ?? mainUrl);
  return [...best.entries()]
    .sort(
      ([ka, a], [kb, b]) =>
        Number(kb === main) - Number(ka === main) || seen(b) - seen(a),
    )
    .map(([canonicalUrl, row]) => ({ canonicalUrl, row }));
};
export const getMintInfoByUrlMap = (rows: Row[]): Map<string, Row> => {
  const map = new Map<string, Row>();
  for (const r of rows) {
    const u = MU.normalizeMintUrl(r.url ?? "");
    if (!u) continue;
    const p = map.get(u);
    if (!p || (isMintDeletedRow(p) && !isMintDeletedRow(r))) map.set(u, r);
  }
  return map;
};
export const getEncounteredMintUrls = (
  proofs: readonly {
    readonly mint: string;
    readonly state: LSH.StoredProof["state"];
  }[],
): string[] =>
  [
    ...new Set(
      proofs
        .filter((p) => p.state === "available")
        .flatMap((p) => MU.normalizeMintUrl(p.mint) || []),
    ),
  ].sort();
const decJ = Schema.decodeUnknownOption(Schema.fromJsonString(JsonValue));
const badJson = (v: string | null | undefined) =>
  has(v) && Option.isNone(decJ(v));
export const repairStoredMintInfoRow = (r: Row): Row => {
  const ib = badJson(r.infoJson);
  const fb = badJson(r.feesJson);
  return !ib && !fb
    ? r
    : {
        ...r,
        feesJson: fb ? null : r.feesJson,
        infoJson: ib ? null : r.infoJson,
        lastCheckedAtSec: null,
      };
};
const iconUrl = (
  mint: string | null | undefined,
  info: string | null | undefined,
): string | null => {
  const t = (info ?? "").trim();
  const base = MU.normalizeMintUrl(mint);
  if (!t || !base) return null;
  try {
    const raw = LSH.findMintInfoIconValue(JSON.parse(t), new Set());
    return raw ? new URL(raw, base).toString() : null;
  } catch {
    return null;
  }
};
export const resolveMintIcon = (
  mint: string | null | undefined,
  info: string | null | undefined,
  failed: ReadonlySet<string>,
): MU.MintIcon => {
  const { origin, host } = MU.getMintOriginAndHost(mint);
  if (!origin)
    return {
      origin: null,
      url: MU.GENERIC_MINT_ICON_DATA_URL,
      host,
      failed: false,
    };
  const cands = [
    iconUrl(mint, info),
    MU.getMintIconOverride(host),
    `${origin}/favicon.ico`,
    MU.GENERIC_MINT_ICON_DATA_URL,
  ];
  const url =
    cands.find((c): c is string => c !== null && !failed.has(c)) ?? null;
  return { origin, url, host, failed: url === null };
};
export const mintInfoRowFields = (
  info: LSH.MintInfo,
): Pick<Row, "feesJson" | "infoJson" | "supportsMpp"> => ({
  supportsMpp: info.supportsMpp ? "1" : null,
  feesJson:
    info.inputFeePpk === null
      ? null
      : JSON.stringify({ ppk: info.inputFeePpk }),
  infoJson: JSON.stringify({ name: info.name, icon_url: info.iconUrl }),
});
const dupGroups = (rows: Row[]) => {
  const act = rows.filter((r) => !isMintDeletedRow(r));
  if (act.length < 2) return [];
  const g = new Map<string, Row[]>();
  for (const r of act) {
    const k = MU.normalizeMintUrl(r.url ?? "");
    if (k && r.id) g.set(k, [...(g.get(k) ?? []), r]);
  }
  return [...g.entries()].filter(([, l]) => l.length > 1);
};
export const buildMintDedupeSignature = (rows: Row[]): string =>
  dupGroups(rows)
    .map(
      ([k, g]) =>
        `${k}:${g
          .map((r) => r.id)
          .sort()
          .join(",")}`,
    )
    .sort()
    .join("|");
export const dedupeMintInfoRows = (rows: Row[]): Row[] | null => {
  const gs = dupGroups(rows);
  if (!gs.length) return null;
  const next = [...rows];
  let changed = false;
  const patch = (id: string, p: Partial<Row>) => {
    const i = next.findIndex((r) => r.id === id);
    if (i >= 0) {
      next[i] = { ...next[i], ...p };
      changed = true;
    }
  };
  for (const [k, g] of gs) {
    const best = [...g].sort((a, b) => cmp(b, a))[0];
    const bu = MU.normalizeMintUrl(best.url);
    if (bu && bu !== k) patch(best.id, { url: k });
    for (const r of g) if (r.id !== best.id) patch(r.id, { isDeleted: 1 });
  }
  return changed ? next : null;
};
export const getMintFeePpk = (
  feesJson: string | null | undefined,
): number | null => {
  const t = (feesJson ?? "").trim();
  if (!t) return null;
  try {
    const p: unknown = JSON.parse(t);
    return isRecord(p) && typeof p.ppk === "number" && Number.isFinite(p.ppk)
      ? p.ppk
      : null;
  } catch {
    return null;
  }
};
