import { decodeNpub, type ProfileMetadata as Meta } from "@linky-fit/linkstr";
import { useLinkstrCommands } from "@linky-fit/linkstr-react";
import { getContactPublicProfile } from "../../lib/contactProfile";
import { getContactQueryPrefill } from "../../lib/contactQueryPrefill";
import * as LP from "../../lib/linkyProfile";
import * as Cache from "../../lib/profileCache";
import { platformAtom } from "../../state/platform";
import type { ContactRowLike } from "../../types/appTypes";
import { getBestNostrName } from "../../utils/formatting";
import * as N5 from "../../utils/nostrNip05";
import { normalizeNpubIdentifier } from "../../utils/nostrNpub";
import { useRegistry } from "../helpers";
import { fetchAndCacheProfile } from "../useLinkstrProfileSync";

export interface ContactSearchCandidate {
  existingContactId?: string;
  isSelf?: boolean;
  isExactMatch: boolean;
  lnAddress: string;
  name: string;
  nip05: string;
  nip05Verified: boolean;
  npub: string;
  pictureUrl: string | null;
  query: string;
  usesLinky: boolean;
}
type Cand = ContactSearchCandidate;
type Exact =
  | { kind: "resolved"; contact: Cand }
  | { kind: "error"; identifier: string }
  | { kind: "none" };
type Fb = {
  name: string;
  lnAddress: string;
  isExactMatch: boolean;
  verifiedNip05?: string;
};
const norm = (s?: string | null) => normalizeNpubIdentifier(s ?? "");
const directNpub = (v: string) => {
  const n = norm(v);
  return n && /^npub1/i.test(n) && decodeNpub(n) ? n : null;
};
export const isExactContactQuery = (q: string) =>
  Boolean(directNpub(q) || N5.parseNip05IdentifierInput(q));
export const useContactCandidates = (
  cs: readonly ContactRowLike[],
  own: string | null,
) => {
  const reg = useRegistry();
  const { fetchProfile } = useLinkstrCommands();
  const toSearchCandidate = (
    npub: string,
    m: Meta | null,
    query: string,
    fb: Fb,
  ): Cand => {
    const existingContactId = cs.find((c) => norm(c.npub) === npub)?.id;
    const isSelf = npub === norm(own);
    const lnAddress =
      getContactPublicProfile(npub, m).lnAddress || fb.lnAddress;
    const name = (m ? getBestNostrName(m) : null) ?? fb.name;
    const nip05 = fb.verifiedNip05 ?? m?.nip05?.trim() ?? "";
    const usesLinky =
      (m !== null && LP.isLinkyProfile(m)) || LP.isLinkyAddress(lnAddress);
    const pictureUrl = Cache.getProfilePictureUrl(m);
    const nip05Verified = fb.verifiedNip05 !== undefined;
    const isExactMatch = fb.isExactMatch;
    return {
      ...(existingContactId && { existingContactId }),
      ...(isSelf && { isSelf }),
      isExactMatch,
      lnAddress,
      name,
      nip05,
      nip05Verified,
      npub,
      pictureUrl,
      query,
      usesLinky,
    };
  };
  const resolveExactContact = async (
    raw: string,
    onCand: (c: Cand) => void,
  ): Promise<Exact> => {
    const { kv, config } = reg.get(platformAtom);
    const finish = async (npub: string, fb: Omit<Fb, "isExactMatch">) => {
      const mk = (m: Meta | null) =>
        toSearchCandidate(npub, m, raw, { ...fb, isExactMatch: true });
      const cached = Cache.loadCachedProfile(kv, npub)?.metadata ?? null;
      onCand(mk(cached));
      const p = fetchAndCacheProfile(kv, fetchProfile, npub).then((m) => {
        const c = mk(m ?? cached);
        return (onCand(c), c);
      });
      const wait = new Promise<null>((r) => setTimeout(() => r(null), 3000));
      const hit = await Promise.race([p, wait]);
      return { contact: hit ?? mk(cached), kind: "resolved" as const };
    };
    const direct = directNpub(raw);
    if (direct) return finish(direct, { lnAddress: "", name: "" });
    if (!N5.parseNip05IdentifierInput(raw)) return { kind: "none" };
    const pre = getContactQueryPrefill(raw);
    const opts = {
      proxyOrigin: config.lnurlProxyOrigin,
      signal: AbortSignal.timeout(3000),
    };
    const r = await N5.resolveNip05Input(raw, opts);
    if (r.kind !== "resolved")
      return r.kind === "error" && !pre.lnAddress
        ? { identifier: r.identifier.identifier, kind: "error" }
        : { kind: "none" };
    const { identifier: id } = r;
    const defLn = id.domain === N5.DEFAULT_NIP05_DOMAIN ? id.identifier : "";
    const lnAddress = pre.lnAddress || defLn;
    const name = pre.name ? id.localPart : "";
    return finish(r.npub, { lnAddress, name, verifiedNip05: id.identifier });
  };
  return { resolveExactContact, toSearchCandidate };
};
