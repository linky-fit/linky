import { Option, Schema } from "effect";
import { JsonValue } from "../types/json";
import { findMintInfoIconValue, MintProfile } from "@linky-fit/linkshu";
import type { MintInfo, StoredProof } from "@linky-fit/linkshu";
import {
  GENERIC_MINT_ICON_DATA_URL,
  getMintIconOverride,
  getMintOriginAndHost,
  normalizeMintUrl,
} from "../utils/mint";
import type { MintIcon } from "../utils/mint";
import type { LocalMintInfoRow } from "../types/appTypes";
import { isRecord } from "../utils/unknown";

interface MintInfoRowLike {
  feesJson?: LocalMintInfoRow["feesJson"];
  firstSeenAtSec?: LocalMintInfoRow["firstSeenAtSec"];
  id?: string | null;
  infoJson?: LocalMintInfoRow["infoJson"];
  isDeleted?: LocalMintInfoRow["isDeleted"];
  lastSeenAtSec?: LocalMintInfoRow["lastSeenAtSec"];
  supportsMpp?: LocalMintInfoRow["supportsMpp"];
  url?: string | null | undefined;
}

export const isMintDeletedRow = (row: MintInfoRowLike): boolean =>
  row.isDeleted === 1 || row.isDeleted === "1";

const getLastSeenAtSec = (row: MintInfoRowLike): number =>
  (row.lastSeenAtSec ?? 0) || 0;

const hasJsonText = (value: string | null | undefined): boolean =>
  Boolean((value ?? "").trim().length);

const compareMintRows = (
  left: MintInfoRowLike,
  right: MintInfoRowLike,
): number => {
  const recencyDifference = getLastSeenAtSec(left) - getLastSeenAtSec(right);
  if (recencyDifference !== 0) return recencyDifference;

  const infoDifference =
    Number(hasJsonText(left.infoJson)) - Number(hasJsonText(right.infoJson));
  if (infoDifference !== 0) return infoDifference;

  return (
    Number(hasJsonText(left.feesJson)) - Number(hasJsonText(right.feesJson))
  );
};

const getCanonicalMintUrl = (row: MintInfoRowLike): string | null => {
  const raw = row.url ?? "";
  return normalizeMintUrl(raw);
};

export const getActiveMintInfoRows = (
  mintInfoAll: LocalMintInfoRow[],
): LocalMintInfoRow[] => {
  return [...mintInfoAll]
    .filter((row) => !isMintDeletedRow(row))
    .sort((a, b) => getLastSeenAtSec(b) - getLastSeenAtSec(a));
};

export const getMintInfoDedupedRows = (
  mintInfo: LocalMintInfoRow[],
  defaultMintUrl: string | null,
  mainMintUrl: string,
): Array<{ canonicalUrl: string; row: LocalMintInfoRow }> => {
  const bestByUrl = new Map<string, LocalMintInfoRow>();

  for (const row of mintInfo) {
    const key = getCanonicalMintUrl(row);
    if (!key) continue;

    const existing = bestByUrl.get(key);
    if (!existing) {
      bestByUrl.set(key, row);
      continue;
    }

    if (compareMintRows(row, existing) > 0) {
      bestByUrl.set(key, row);
    }
  }

  const main = normalizeMintUrl(defaultMintUrl ?? mainMintUrl);

  return Array.from(bestByUrl.entries())
    .sort((a, b) => {
      const aIsMain = main ? a[0] === main : false;
      const bIsMain = main ? b[0] === main : false;
      if (aIsMain !== bIsMain) return aIsMain ? -1 : 1;
      return getLastSeenAtSec(b[1]) - getLastSeenAtSec(a[1]);
    })
    .map(([canonicalUrl, row]) => ({ canonicalUrl, row }));
};

export const getMintInfoByUrlMap = (
  mintInfoAll: LocalMintInfoRow[],
): Map<string, LocalMintInfoRow> => {
  const map = new Map<string, LocalMintInfoRow>();

  for (const row of mintInfoAll) {
    const url = getCanonicalMintUrl(row);
    if (!url) continue;

    const existing = map.get(url);
    if (!existing) {
      map.set(url, row);
      continue;
    }

    const existingDeleted = isMintDeletedRow(existing);
    const rowDeleted = isMintDeletedRow(row);
    if (existingDeleted && !rowDeleted) {
      map.set(url, row);
    }
  }

  return map;
};

/** Mints the wallet currently holds available funds at. */
export const getEncounteredMintUrls = (
  walletProofs: readonly {
    readonly mint: string;
    readonly state: StoredProof["state"];
  }[],
): string[] => {
  const set = new Set<string>();

  for (const proof of walletProofs) {
    if (proof.state !== "available") continue;
    const normalized = normalizeMintUrl(proof.mint);
    if (normalized) set.add(normalized);
  }

  return Array.from(set.values()).sort();
};

const parseJsonText = Schema.decodeUnknownOption(
  Schema.fromJsonString(JsonValue),
);

const isBrokenJsonText = (value: string | null | undefined): boolean =>
  hasJsonText(value) && Option.isNone(parseJsonText(value));

// Rows saved while infoJson/feesJson were cut at 1000 characters hold JSON
// that no longer parses; drop such blobs and the check time so the refresh
// gate fetches the complete mint info again.
export const repairStoredMintInfoRow = (
  row: LocalMintInfoRow,
): LocalMintInfoRow => {
  const infoBroken = isBrokenJsonText(row.infoJson);
  const feesBroken = isBrokenJsonText(row.feesJson);
  if (!infoBroken && !feesBroken) return row;

  return {
    ...row,
    feesJson: feesBroken ? null : row.feesJson,
    infoJson: infoBroken ? null : row.infoJson,
    lastCheckedAtSec: null,
  };
};

const parseProfile = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ profile: MintProfile })),
);

export const getMintProfile = (infoJson: string | null | undefined) =>
  infoJson ? (Option.getOrNull(parseProfile(infoJson))?.profile ?? null) : null;

export const getMintInfoName = (
  infoJson: string | null | undefined,
): string | null => {
  if (!infoJson) return null;
  const info = Option.getOrNull(parseJsonText(infoJson));
  return isRecord(info) && typeof info.name === "string"
    ? info.name.trim() || null
    : null;
};

export const getMintInfoIconUrl = (
  mintUrl: string | null | undefined,
  infoJson: string | null | undefined,
): string | null => {
  const infoText = (infoJson ?? "").trim();
  if (!infoText) return null;

  const normalizedMintUrl = normalizeMintUrl(mintUrl);
  if (!normalizedMintUrl) return null;

  const info = Option.getOrNull(parseJsonText(infoText));
  if (!info) return null;
  const rawIcon = findMintInfoIconValue(info, new Set());
  if (!rawIcon) return null;

  try {
    const url = new URL(rawIcon, normalizedMintUrl).toString();
    return url.startsWith("https://") || url.startsWith("data:image/")
      ? url
      : null;
  } catch {
    return null;
  }
};

// Candidates in order of preference; the first one not known to have failed
// wins, so an icon arriving with refreshed mint info is tried as soon as it
// appears, while a URL that already failed is never loaded again.
export const resolveMintIcon = (
  mint: string | null | undefined,
  infoJson: string | null | undefined,
  failedIconUrls: ReadonlySet<string>,
): MintIcon => {
  const { origin, host } = getMintOriginAndHost(mint);
  if (!origin) {
    return {
      origin: null,
      url: GENERIC_MINT_ICON_DATA_URL,
      host,
      failed: false,
    };
  }

  const candidates = [
    getMintInfoIconUrl(mint, infoJson),
    getMintIconOverride(host),
    origin.startsWith("https://") ? `${origin}/favicon.ico` : null,
    GENERIC_MINT_ICON_DATA_URL,
  ];
  const isUsable = (candidate: string | null): candidate is string =>
    candidate !== null && !failedIconUrls.has(candidate);
  const url = candidates.find(isUsable) ?? null;

  return { origin, url, host, failed: url === null };
};

export const mintInfoRowFields = (
  info: MintInfo,
): Pick<LocalMintInfoRow, "feesJson" | "infoJson" | "supportsMpp"> => ({
  supportsMpp: info.supportsMpp ? "1" : null,
  feesJson:
    info.inputFeePpk === null
      ? null
      : JSON.stringify({ ppk: info.inputFeePpk }),
  infoJson: JSON.stringify({
    name: info.name,
    icon_url: info.iconUrl,
    profile: info.profile,
  }),
});

interface DuplicateRow extends MintInfoRowLike {
  id: string;
  url: string;
}

interface DuplicateGroup {
  key: string;
  rows: DuplicateRow[];
}

const getDuplicateGroups = (
  mintInfoAll: LocalMintInfoRow[],
): DuplicateGroup[] => {
  const active = mintInfoAll.filter((row) => !isMintDeletedRow(row));
  if (active.length < 2) return [];

  const grouped = new Map<string, DuplicateRow[]>();
  for (const row of active) {
    const key = getCanonicalMintUrl(row);
    const id = row.id;
    if (!key || !id) continue;
    const existing = grouped.get(key);
    const withTypes = {
      ...row,
      id,
      url: row.url,
    };
    if (existing) existing.push(withTypes);
    else grouped.set(key, [withTypes]);
  }

  return Array.from(grouped.entries())
    .filter(([, rows]) => rows.length > 1)
    .map(([key, rows]) => ({ key, rows }));
};

const chooseBestDuplicateRow = (rows: DuplicateRow[]): DuplicateRow => {
  return [...rows].sort((a, b) => compareMintRows(b, a))[0];
};

export const buildMintDedupeSignature = (
  mintInfoAll: LocalMintInfoRow[],
): string => {
  const groups = getDuplicateGroups(mintInfoAll);
  return groups
    .map(
      ({ key, rows }) =>
        `${key}:${rows
          .map((row) => row.id)
          .sort()
          .join(",")}`,
    )
    .sort()
    .join("|");
};

export const dedupeMintInfoRows = (
  mintInfoAll: LocalMintInfoRow[],
): LocalMintInfoRow[] | null => {
  const groups = getDuplicateGroups(mintInfoAll);
  if (groups.length === 0) return null;

  const next = [...mintInfoAll];
  let didChange = false;

  const applyPatch = (patch: Partial<LocalMintInfoRow> & { id: string }) => {
    const id = patch.id;
    if (!id) return;

    const idx = next.findIndex((row) => row.id === id);
    if (idx < 0) return;

    next[idx] = { ...next[idx], ...patch };
    didChange = true;
  };

  for (const { key, rows } of groups) {
    const best = chooseBestDuplicateRow(rows);

    const bestUrl = normalizeMintUrl(best.url);
    if (bestUrl && bestUrl !== key) {
      applyPatch({ id: best.id, url: key });
    }

    for (const row of rows) {
      if (row.id === best.id) continue;
      applyPatch({ id: row.id, isDeleted: 1 });
    }
  }

  return didChange ? next : null;
};

export const getMintFeePpk = (
  feesJson: string | null | undefined,
): number | null => {
  const text = (feesJson ?? "").trim();
  if (!text) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    if (!isRecord(parsed)) return null;
    const ppk = parsed.ppk;
    return typeof ppk === "number" && Number.isFinite(ppk) ? ppk : null;
  } catch {
    return null;
  }
};
