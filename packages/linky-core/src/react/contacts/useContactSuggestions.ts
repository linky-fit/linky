import {
  encodeNpub,
  type ProfileMetadata,
  type Pubkey,
} from "@linky-fit/linkstr";
import * as LR from "@linky-fit/linkstr-react";
import { Exit } from "effect";
import { useEffect } from "react";
import { omitSyntheticContactLightningAddress as omitSyn } from "../../lib/derivedProfile";
import { isLinkyProfile } from "../../lib/linkyProfile";
import { getProfilePictureUrl as picOf } from "../../lib/profileCache";
import * as CF from "../../state/contacts/contactForm";
import * as Fmt from "../../utils/formatting";

const DISCOVERY = {
  activeWindowSeconds: 3600,
  activityKinds: [30315],
  authorScanLimit: 200,
};
type Hit = { readonly pubkey: Pubkey; readonly metadata: ProfileMetadata };
const pick = (hits: readonly Hit[], known: Set<string>) => {
  const out: CF.ContactSuggestionCandidate[] = [];
  for (const { pubkey, metadata: m } of hits) {
    if (out.length >= 3) break;
    const npub = encodeNpub(pubkey);
    if (known.has(npub) || !isLinkyProfile(m)) continue;
    const displayLnAddress = (m.lud16 ?? "").trim() || (m.lud06 ?? "").trim();
    const lnAddress = omitSyn(displayLnAddress, npub);
    const name =
      Fmt.getBestNostrName(m) ?? (lnAddress || Fmt.formatShortNpub(npub));
    const [pictureUrl, query] = [picOf(m), lnAddress || npub];
    out.push({ displayLnAddress, lnAddress, name, npub, pictureUrl, query });
  }
  return out;
};
export const useContactSuggestions = (on: boolean, knownKey: string): void => {
  const set = LR.useAtomSet(CF.contactSuggestionsAtom);
  const ok =
    (LR.useAtomValue(LR.linkstrConfigAtom)?.readRelays.length ?? 0) > 0;
  const { discoverActiveProfiles } = LR.useLinkstrCommands();
  useEffect(() => {
    if (!on || !ok) return set((c) => (c.length ? [] : c));
    const known = new Set(knownKey ? knownKey.split("\n") : []);
    let dead = false;
    void discoverActiveProfiles(DISCOVERY)
      .then(
        (ex) => !dead && set(Exit.isSuccess(ex) ? pick(ex.value, known) : []),
      )
      .catch(() => !dead && set([]));
    return () => void (dead = true);
  }, [discoverActiveProfiles, knownKey, ok, on, set]);
};
