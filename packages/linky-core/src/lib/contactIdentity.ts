import * as LSTR from "@linky-fit/linkstr";
import type { ContactIdentityRowLike } from "../types/appTypes";
import { boundedMemo } from "../utils/boundedMemo";
import { UNKNOWN_CONTACT_ID_PREFIX as PFX } from "../utils/constants";
import { normalizeNpubIdentifier } from "../utils/nostrNpub";
const parsePk = boundedMemo(LSTR.parsePubkey, 2_000);
export const decodeNpubOnce = boundedMemo(LSTR.decodeNpub, 2_000);
export const normalizePubkeyHex = (
  v: string | null | undefined,
): LSTR.Pubkey | null => parsePk((v ?? "").trim().toLowerCase());
export const buildUnknownContactId = (
  pk: string | null | undefined,
): string | null => {
  const n = normalizePubkeyHex(pk);
  return n ? `${PFX}${n}` : null;
};
export const isUnknownContactId = (id: string | null | undefined): boolean =>
  (id ?? "").trim().toLowerCase().startsWith(PFX);
export const readUnknownContactIdPubkey = (
  id: string | null | undefined,
): LSTR.Pubkey | null => {
  const n = (id ?? "").trim().toLowerCase();
  return n.startsWith(PFX) ? normalizePubkeyHex(n.slice(PFX.length)) : null;
};
export const resolveNostrChatIdentity = async (
  nsec: string,
  c: ContactIdentityRowLike,
): Promise<{
  contactPubHex: string;
  myPubHex: string;
  privBytes: LSTR.NostrSecretKey;
} | null> => {
  const id = LSTR.identityFromNsec(nsec);
  if (!id) throw new Error("invalid nsec");
  const npub = normalizeNpubIdentifier(c.npub ?? "");
  const contactPubHex =
    normalizePubkeyHex(c.unknownPubkeyHex) ??
    (npub ? LSTR.parsePubkey(npub) : null);
  return contactPubHex
    ? { contactPubHex, myPubHex: id.pubkey, privBytes: id.secretKey }
    : null;
};
