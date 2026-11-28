import { useAtomValue } from "@linky-fit/linkstr-react";
import React from "react";
import { requestMintUrls } from "@linky-fit/linky-core/lib/requestMintUrls";
import { MAIN_MINT_URL } from "../../../utils/mint";
import { mintInfoDedupedAtom } from "@linky-fit/linky-core/state/wallet/mintInfo";
import { useAllowTestMints } from "../useAllowTestMints";
import { useDefaultMintUrl } from "../wallet/useDefaultMint";

export const useRequestMintUrls = (): string[] => {
  const { allowTestMints } = useAllowTestMints();
  const defaultMintUrl = useDefaultMintUrl();
  const rows = useAtomValue(mintInfoDedupedAtom);
  return React.useMemo(
    () =>
      requestMintUrls({
        allowTestMints,
        defaultMintUrl,
        mainMintUrl: MAIN_MINT_URL,
        mintUrls: rows.map((entry) => entry.canonicalUrl),
      }),
    [allowTestMints, defaultMintUrl, rows],
  );
};
