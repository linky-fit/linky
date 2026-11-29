import React from "react";
import { fetchNpubCashInfo } from "../../state/wallet/npubCash";
import { parseNpubCashProfileInfo } from "../../utils/npubCashInfo";

const OWNED_ADDRESSES_RETRY_MS = 15_000;

interface UseOwnedLightningAddressesParams {
  currentNpub: string | null;
  /** Off while network work must wait; the lookup runs again once it is on. Defaults to on. */
  enabled?: boolean;
  currentNsec: string | null;
  /** Linky's npubcash-server, `AppConfig.npubCash.serverUrl`. */
  serverUrl: string;
  setOwnedProfileLightningAddresses: (addresses: string[]) => void;
  setOwnedProfileLightningAddressesLoading: (loading: boolean) => void;
}

/** Loads the lightning addresses npub.cash holds for the identity, retrying until it answers. */
export const useOwnedLightningAddresses = ({
  currentNpub,
  currentNsec,
  enabled = true,
  serverUrl,
  setOwnedProfileLightningAddresses,
  setOwnedProfileLightningAddressesLoading,
}: UseOwnedLightningAddressesParams) => {
  React.useEffect(() => {
    if (!enabled) return;
    setOwnedProfileLightningAddresses([]);
    if (!currentNpub || !currentNsec) {
      setOwnedProfileLightningAddressesLoading(false);
      return;
    }
    setOwnedProfileLightningAddressesLoading(true);
    const controller = new AbortController();
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      const info = await fetchNpubCashInfo(
        serverUrl,
        currentNsec,
        controller.signal,
      ).catch(() => null);
      if (controller.signal.aborted) return;
      if (info === null) {
        retryTimer = setTimeout(() => void load(), OWNED_ADDRESSES_RETRY_MS);
        return;
      }
      setOwnedProfileLightningAddresses(
        parseNpubCashProfileInfo(info).ownedLightningAddresses,
      );
      setOwnedProfileLightningAddressesLoading(false);
    };
    void load();
    return () => {
      controller.abort();
      clearTimeout(retryTimer);
    };
  }, [
    currentNpub,
    currentNsec,
    enabled,
    serverUrl,
    setOwnedProfileLightningAddresses,
    setOwnedProfileLightningAddressesLoading,
  ]);
};
