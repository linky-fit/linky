import { Schema } from "effect";
import { Atom } from "effect/reactivity";
import * as H from "../../lib/mintInfoHelpers";
import type { LocalMintInfoRow } from "../../types/appTypes";
import { LOCAL_MINT_INFO_STORAGE_KEY_PREFIX } from "../../utils/constants";
import { normalizeMintUrl } from "../../utils/mint";
import { readKvJson, writeKvJson } from "../../utils/storage";
import { makeLocalId } from "../../utils/validation";
import { asyncVal, keep, keepRead, platformAtom, selfOf } from "../platform";
import { appOwnerIdAtom } from "../session/store";
import { defaultMintAtom } from "./defaultMint";
import { ownerStorageKey } from "./ownerStorage";
const OptVal = Schema.optional(
  Schema.NullOr(Schema.Union([Schema.String, Schema.Number, Schema.Boolean])),
);
const OptStr = Schema.optional(Schema.NullOr(Schema.String));
const OptNum = Schema.optional(Schema.NullOr(Schema.Number));
const isStoredRow = Schema.is(
  Schema.Struct({
    feesJson: OptStr,
    firstSeenAtSec: OptNum,
    id: Schema.String,
    infoJson: OptStr,
    isDeleted: OptVal,
    lastCheckedAtSec: OptNum,
    lastSeenAtSec: OptNum,
    supportsMpp: OptVal,
    url: Schema.String,
  }),
);
const keyOf = (id: string) =>
  ownerStorageKey(LOCAL_MINT_INFO_STORAGE_KEY_PREFIX, id);
type OwnedRows = Readonly<{ ownerId: string | null; rows: LocalMintInfoRow[] }>;
const ownedRowsAtom = Atom.keepAlive(
  Atom.writable(
    (get): OwnedRows => {
      const ownerId = asyncVal(get(appOwnerIdAtom));
      const cur = selfOf<OwnedRows>(get);
      if (cur !== undefined && cur.ownerId === ownerId) return cur;
      return {
        ownerId,
        rows:
          ownerId === null
            ? []
            : readKvJson(
                get(platformAtom).kv,
                keyOf(ownerId),
                Schema.Array(Schema.Unknown),
                [],
              )
                .filter(isStoredRow)
                .map(H.repairStoredMintInfoRow),
      };
    },
    (ctx, rows: LocalMintInfoRow[]) => {
      const { ownerId } = ctx.get(ownedRowsAtom);
      if (ownerId === null) return;
      writeKvJson(ctx.get(platformAtom).kv, keyOf(ownerId), rows);
      ctx.setSelf({ ownerId, rows });
    },
  ),
);
export const mintInfoRowsAtom = Atom.writable(
  (get) => get(ownedRowsAtom).rows,
  (ctx, rows: LocalMintInfoRow[]) => ctx.set(ownedRowsAtom, rows),
);
export const mintInfoByUrlAtom = Atom.readable((get) =>
  H.getMintInfoByUrlMap(get(mintInfoRowsAtom)),
);
export const mintInfoDedupedAtom = Atom.readable((get) =>
  H.getMintInfoDedupedRows(
    H.getActiveMintInfoRows(get(mintInfoRowsAtom)),
    get(defaultMintAtom),
    get(platformAtom).config.mainMintUrl,
  ),
);
export const mintRuntimeAtom = keep<
  Readonly<
    Record<
      string,
      Readonly<{ lastCheckedAtSec: number; latencyMs: number | null }>
    >
  >
>({});
export const failedMintIconUrlsAtom = keep<ReadonlySet<string>>(new Set());
export const mintInfoRefreshesAtom = keepRead(() => ({
  inFlight: new Set<string>(),
  lastSuccessfulAtSec: new Map<string, number>(),
}));
export const isMintDeleted = (
  rows: readonly LocalMintInfoRow[],
  url: string,
) => {
  const cleaned = normalizeMintUrl(url);
  return (
    Boolean(cleaned) &&
    rows.some(
      (r) => normalizeMintUrl(r.url) === cleaned && H.isMintDeletedRow(r),
    )
  );
};
export const touchedMintInfoRows = (
  rows: LocalMintInfoRow[],
  url: string,
  nowSec: number,
): LocalMintInfoRow[] | null => {
  const ex = H.getMintInfoByUrlMap(rows).get(url);
  const now = Math.max(1, Math.floor(nowSec));
  if (!ex || H.isMintDeletedRow(ex))
    return [
      ...rows,
      {
        id: makeLocalId(),
        url,
        firstSeenAtSec: now,
        lastSeenAtSec: now,
        supportsMpp: null,
        feesJson: null,
        infoJson: null,
      },
    ];
  const firstSeen =
    (ex.firstSeenAtSec ?? 0) > 0 ? Math.floor(Number(ex.firstSeenAtSec)) : now;
  const idx = rows.findIndex((r) => r.id === ex.id);
  const cur = rows[idx];
  if (
    idx < 0 ||
    !cur ||
    (cur.url === url &&
      (cur.firstSeenAtSec ?? 0) === firstSeen &&
      (cur.lastSeenAtSec ?? 0) === now)
  )
    return null;
  const next = [...rows];
  next[idx] = { ...cur, url, firstSeenAtSec: firstSeen, lastSeenAtSec: now };
  return next;
};
export const refreshedMintInfoRows = (
  rows: LocalMintInfoRow[],
  url: string,
  fields: ReturnType<typeof H.mintInfoRowFields>,
  nowSec: number,
): LocalMintInfoRow[] => {
  const next = [...rows];
  const idx = next.findIndex((r) => normalizeMintUrl(r.url) === url);
  const cur = next[idx];
  if (cur !== undefined) {
    next[idx] = { ...cur, ...fields, lastCheckedAtSec: nowSec };
    return next;
  }
  next.push({
    id: makeLocalId(),
    url,
    firstSeenAtSec: nowSec,
    lastSeenAtSec: nowSec,
    ...fields,
    lastCheckedAtSec: nowSec,
  });
  return next;
};
export const deletedMintInfoRows = (
  rows: readonly LocalMintInfoRow[],
  url: string,
): LocalMintInfoRow[] =>
  rows.map((r) =>
    normalizeMintUrl(r.url) === url ? { ...r, isDeleted: 1 } : r,
  );
