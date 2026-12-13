import { useAtomValue } from "@linky-fit/linkstr-react";
import { useEffect, useState } from "react";
import { platformAtom } from "../../state/platform";
import * as N5 from "../../utils/nostrNip05";

const cache = new Map<string, Promise<string | null>>();
const verify = (nip05: string, npub: string, proxyOrigin: string | null) => {
  const k = `${nip05.toLowerCase()} ${npub} ${proxyOrigin}`;
  const hit = cache.get(k);
  if (hit) return hit;
  if (cache.size >= 200) cache.clear();
  const opts = { signal: AbortSignal.timeout(5000), proxyOrigin };
  const p = N5.resolveVerifiedNip05Identifier(nip05, npub, opts).catch(
    () => null,
  );
  return (cache.set(k, p), p);
};
export const useVerifiedNip05 = (
  npub: string | null,
  nip05: string | null | undefined,
): string | null => {
  const proxy = useAtomValue(platformAtom).config.lnurlProxyOrigin;
  const trim = (nip05 ?? "").trim();
  const claim = N5.isNpubDefaultNip05(trim) ? "" : trim;
  const [v, setV] = useState<{ id: string | null; k: string } | null>(null);
  const k = `${claim} ${npub ?? ""}`;
  useEffect(() => {
    if (!npub || !claim) return;
    let dead = false;
    void verify(claim, npub, proxy).then((id) => !dead && setV({ id, k }));
    return () => void (dead = true);
  }, [claim, k, npub, proxy]);
  return v?.k === k ? v.id : null;
};
