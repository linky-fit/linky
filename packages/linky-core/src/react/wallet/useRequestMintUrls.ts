import { useAtomValue } from "@linky-fit/linkstr-react";
import React from "react";
import { requestMintUrls } from "../../lib/requestMintUrls";
import { mintInfoDedupedAtom } from "../../state/wallet/mintInfo";
import { useAllowTestMints } from "./useAllowTestMints";
import { useDefaultMintUrl } from "./useDefaultMint";

/** The mints a payment request offers; `mainMintUrl` stands in while no default mint is chosen. */
export const useRequestMintUrls = (mainMintUrl: string): string[] => {
  const { allowTestMints } = useAllowTestMints();
  const defaultMintUrl = useDefaultMintUrl();
  const rows = useAtomValue(mintInfoDedupedAtom);
  return React.useMemo(
    () =>
      requestMintUrls({
        allowTestMints,
        defaultMintUrl,
        mainMintUrl,
        mintUrls: rows.map((entry) => entry.canonicalUrl),
      }),
    [allowTestMints, defaultMintUrl, mainMintUrl, rows],
  );
};
