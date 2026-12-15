import { useAtomSuspense, useAtomValue } from "@linky-fit/linkstr-react";
import React from "react";
import {
  defaultMintAtom,
  defaultMintCommandsAtom,
} from "../../state/wallet/defaultMint";
import { useSetting } from "../useLinksync";

/** The mint new funds arrive at. */
export const useDefaultMintUrl = () => useAtomValue(defaultMintAtom);

/** The default mint's host, as Settings lists it. */
export const useDefaultMintDisplay = (): string | null => {
  const defaultMintUrl = useDefaultMintUrl();
  if (!defaultMintUrl) return null;
  try {
    return new URL(defaultMintUrl).host;
  } catch {
    return defaultMintUrl;
  }
};

export const useDefaultMint = () => {
  const commands = useAtomSuspense(defaultMintCommandsAtom).value;
  const defaultMintUrl = useAtomValue(defaultMintAtom);
  const syncedDefaultMint = useSetting("defaultMint");

  React.useEffect(() => {
    commands.adoptSyncedDefaultMint(syncedDefaultMint);
  }, [commands, syncedDefaultMint]);

  return {
    defaultMintUrl,
    setDefaultMint: commands.setDefaultMint,
  };
};
