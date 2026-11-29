import {
  RegistryContext,
  useAtomSuspense,
  useAtomValue,
} from "@linky-fit/linkstr-react";
import React from "react";
import type { Route } from "../../../types/route";
import { normalizeMintUrl } from "@linky-fit/linky-core/utils/mint";
import {
  useNpubCash as useCoreNpubCash,
  type UseNpubCashParams,
} from "@linky-fit/linky-core/react/wallet/useNpubCash";
import { defaultMintCommandsAtom } from "@linky-fit/linky-core/state/wallet/defaultMint";
import {
  makeNpubCashAuthHeader,
  npubCashSyncedMintAtom,
  updateNpubCashMint,
} from "@linky-fit/linky-core/state/wallet/npubCash";
import {
  currentNpubAtom,
  currentNsecAtom,
} from "@linky-fit/linky-core/state/session/session";
import { usePushToast, useSetStatus, useTranslation } from "../shell";
import { NPUB_CASH_SERVER_BASE_URL } from "../../../utils/npubCashServer";

/** Signs npub.cash calls with the session's nostr key. */
export const useNpubCashAuthHeader = () => {
  const currentNsec = useAtomValue(currentNsecAtom);
  return React.useCallback(
    (url: string, method: string, payload?: Record<string, string>) =>
      makeNpubCashAuthHeader(currentNsec, url, method, payload),
    [currentNsec],
  );
};

const isUrl = (value: string): boolean => {
  try {
    new URL(value);
    return true;
  } catch {
    return false;
  }
};

/** `useNpubCash` on Linky's npubcash-server, leaving profile edit mode off the edit route. */
export const useNpubCash = ({
  routeKind,
  setIsProfileEditing,
  ...params
}: Omit<UseNpubCashParams, "routeKind" | "serverUrl"> & {
  routeKind: Route["kind"];
  setIsProfileEditing: (editing: boolean) => void;
}) => {
  useCoreNpubCash({
    ...params,
    routeKind,
    serverUrl: NPUB_CASH_SERVER_BASE_URL,
  });

  React.useEffect(() => {
    // Leave edit mode unless the dedicated edit route is active.
    if (routeKind !== "profileEdit") setIsProfileEditing(false);
  }, [routeKind, setIsProfileEditing]);
};

/** Makes `mintUrl` the default mint, at npub.cash first; moves no funds. */
export const useApplyDefaultMint = () => {
  const registry = React.useContext(RegistryContext);
  const currentNpub = useAtomValue(currentNpubAtom);
  const currentNsec = useAtomValue(currentNsecAtom);
  const { setDefaultMint } = useAtomSuspense(defaultMintCommandsAtom).value;
  const pushToast = usePushToast();
  const setStatus = useSetStatus();
  const { t } = useTranslation();
  return React.useCallback(
    async (mintUrl: string): Promise<boolean> => {
      const cleaned = normalizeMintUrl(mintUrl);
      if (!isUrl(cleaned)) {
        pushToast(t("mintUrlInvalid"));
        return false;
      }
      try {
        setStatus(t("mintUpdating"));
        await updateNpubCashMint({
          currentNpub,
          currentNsec,
          mint: cleaned,
          serverUrl: NPUB_CASH_SERVER_BASE_URL,
        });
      } catch (error) {
        pushToast(
          String(error ?? "").includes("Missing nsec")
            ? t("profileMissingNpub")
            : t("mintUpdateFailed"),
        );
        setStatus(null);
        return false;
      }
      registry.set(npubCashSyncedMintAtom, cleaned);
      await setDefaultMint(cleaned);
      setStatus(t("mintSaved"));
      return true;
    },
    [
      currentNpub,
      currentNsec,
      pushToast,
      registry,
      setDefaultMint,
      setStatus,
      t,
    ],
  );
};
