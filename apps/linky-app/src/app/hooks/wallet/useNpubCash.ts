import { useAtomValue } from "@linky-fit/linkstr-react";
import React from "react";
import type { Route } from "../../../types/route";
import {
  useNpubCash as useCoreNpubCash,
  type UseNpubCashParams,
} from "@linky-fit/linky-core/react/wallet/useNpubCash";
import { useApplyDefaultMint as useCoreApplyDefaultMint } from "@linky-fit/linky-core/react/wallet/useApplyDefaultMint";
import { makeNpubCashAuthHeader } from "@linky-fit/linky-core/state/wallet/npubCash";
import { currentNsecAtom } from "@linky-fit/linky-core/state/session/session";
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

/** `useApplyDefaultMint` at Linky's npubcash-server. */
export const useApplyDefaultMint = () =>
  useCoreApplyDefaultMint(NPUB_CASH_SERVER_BASE_URL);
