import { useAtomSuspense, useAtomValue } from "@linky-fit/linkstr-react";
import { useEffect } from "react";
import * as DM from "../../state/wallet/defaultMint";
import { formatMintHost } from "../../utils/mint";
import { useSetting } from "../useLinksync";

export const useDefaultMintUrl = () => useAtomValue(DM.defaultMintAtom);
export const useDefaultMintDisplay = () => {
  const u = useDefaultMintUrl();
  return u ? formatMintHost(u) : null;
};
export const useDefaultMint = () => {
  const cmd = useAtomSuspense(DM.defaultMintCommandsAtom).value;
  const synced = useSetting("defaultMint");
  useEffect(() => void cmd.seedOnboardingDefaultMint(), [cmd]);
  useEffect(() => cmd.adoptSyncedDefaultMint(synced), [cmd, synced]);
  return {
    defaultMintChoice: useAtomValue(DM.defaultMintChoiceAtom),
    defaultMintUrl: useAtomValue(DM.defaultMintAtom),
    setDefaultMint: cmd.setDefaultMint,
    suggestDefaultMint: cmd.suggestDefaultMint,
  };
};
