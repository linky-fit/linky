import { useEffect } from "react";
import { fetchNpubCashInfo } from "../../state/wallet/npubCash";
import { parseNpubCashProfileInfo } from "../../utils/npubCashInfo";

export const useOwnedLightningAddresses = (p: {
  currentNpub: string | null;
  enabled?: boolean;
  currentNsec: string | null;
  serverUrl: string;
  setOwnedProfileLightningAddresses: (addresses: string[]) => void;
  setOwnedProfileLightningAddressesLoading: (loading: boolean) => void;
}) => {
  const {
    currentNpub: npub,
    currentNsec: nsec,
    enabled = true,
    serverUrl: url,
  } = p;
  const setAddrs = p.setOwnedProfileLightningAddresses;
  const setLoad = p.setOwnedProfileLightningAddressesLoading;
  useEffect(() => {
    if (!enabled) return;
    setAddrs([]);
    if (!npub || !nsec) return setLoad(false);
    setLoad(true);
    const ac = new AbortController();
    let t: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      const info = await fetchNpubCashInfo(url, nsec, ac.signal).catch(
        () => null,
      );
      if (ac.signal.aborted) return;
      if (!info) {
        t = setTimeout(() => void load(), 15_000);
        return;
      }
      setAddrs(parseNpubCashProfileInfo(info).ownedLightningAddresses);
      setLoad(false);
    };
    void load();
    return () => {
      ac.abort();
      clearTimeout(t);
    };
  }, [enabled, npub, nsec, setAddrs, setLoad, url]);
};
