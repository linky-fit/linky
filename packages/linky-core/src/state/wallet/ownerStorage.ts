import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import {
  CASHU_SEEN_MINTS_STORAGE_KEY,
  normalizeMintUrl,
} from "../../utils/mint";
import { readKvJson, writeKvJson } from "../../utils/storage";
import { keepRead, platformAtom } from "../platform";
import { appOwnerIdAtom } from "../session/store";
export const ownerStorageKey = (prefix: string, ownerId: string): string =>
  `${prefix}.${ownerId}`;
export const ownerStorageAtom = keepRead((get) =>
  AsyncResult.map(get(appOwnerIdAtom), (ownerId) => {
    const { kv } = get(platformAtom);
    const key = (prefix: string) => ownerStorageKey(prefix, ownerId);
    const readSeenMints = () =>
      readKvJson(
        kv,
        key(CASHU_SEEN_MINTS_STORAGE_KEY),
        Schema.Array(Schema.String),
        [],
      )
        .map(normalizeMintUrl)
        .filter(Boolean);
    return {
      key,
      readSeenMints,
      rememberSeenMint: (mintUrl: string | null | undefined) => {
        const cleaned = normalizeMintUrl(mintUrl);
        if (!cleaned) return;
        const seen = new Set(readSeenMints());
        if (seen.has(cleaned)) return;
        seen.add(cleaned);
        writeKvJson(
          kv,
          key(CASHU_SEEN_MINTS_STORAGE_KEY),
          [...seen].slice(0, 50),
        );
      },
    };
  }),
);
