import type { ProfileMetadata } from "@linky-fit/linkstr";
import type { KeyValueStorage } from "@linky-fit/linksync/evolu";
import { useAtom, useLinkstrCommands } from "@linky-fit/linkstr-react";
import type React from "react";
import { useEffect, useMemo, useRef } from "react";
import * as PC from "../../lib/profileCache";
import { unknownNamesAtom } from "../../state/contacts/chatContacts";
import type { LocalNostrMessage } from "../../types/appTypes";
import { getBestNostrName as best } from "../../utils/formatting";
import { normalizeNpubIdentifier as norm } from "../../utils/nostrNpub";
import { useLatest } from "../useLatest";
import { fetchAndCacheProfiles as fetchCache } from "../useLinkstrProfileSync";

const NPUB_RE =
  /(?:nostr:)?npub1[023456789acdefghjklmnpqrstuvwxyz]+(?:@npub\.cash)?/gi;
type Pics = Readonly<Record<string, string | null>>;
export const useUnknownSenderProfiles = (p: {
  chatMessages: readonly LocalNostrMessage[];
  enabled: boolean;
  kv: KeyValueStorage;
  setNostrPictureByNpub: React.Dispatch<React.SetStateAction<Pics>>;
  unknownContacts: ReadonlyArray<{ readonly npub?: string | null }>;
}) => {
  const [names, setNames] = useAtom(unknownNamesAtom);
  const fly = useRef(new Set<string>());
  const namesRef = useLatest(names);
  const { fetchProfiles } = useLinkstrCommands();
  const { chatMessages: msgs, enabled, kv, unknownContacts: ucs } = p;
  const setPics = p.setNostrPictureByNpub;
  const npubs = useMemo(() => {
    const cs = ucs.map((c) => c.npub ?? "");
    const ms = msgs.flatMap((m) => m.content.match(NPUB_RE) ?? []);
    return [...new Set([...cs, ...ms].flatMap((r) => norm(r) ?? []))];
  }, [msgs, ucs]);
  useEffect(() => {
    let stop = false;
    const apply = (n: string, meta: ProfileMetadata | null) => {
      if (stop) return;
      const v = meta ? best(meta) : null;
      setNames((x) => (x[n] !== undefined ? x : { ...x, [n]: v }));
      const url = PC.getProfilePictureUrl(meta);
      if (url) setPics((x) => (n in x ? x : { ...x, [n]: url }));
    };
    void (async () => {
      const miss: string[] = [];
      for (const n of npubs) {
        if (namesRef.current[n] !== undefined) continue;
        const c = PC.loadCachedProfile(kv, n);
        if (c) apply(n, c.metadata);
        else if (enabled && !fly.current.has(n)) miss.push(n);
      }
      if (!miss.length) return;
      miss.forEach((n) => fly.current.add(n));
      try {
        for (const [n, m] of await fetchCache(kv, fetchProfiles, miss))
          apply(n, m);
      } finally {
        miss.forEach((n) => fly.current.delete(n));
      }
    })();
    return () => void (stop = true);
  }, [enabled, fetchProfiles, kv, namesRef, npubs, setNames, setPics]);
};
