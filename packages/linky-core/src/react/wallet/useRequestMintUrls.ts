import { useAtomValue } from "@linky-fit/linkstr-react";
import { useMemo } from "react";
import { requestMintUrls } from "../../lib/requestMintUrls";
import { allowTestMintsAtom } from "../../state/session/settings";
import { mintInfoDedupedAtom } from "../../state/wallet/mintInfo";
import { useDefaultMintUrl } from "./useDefaultMint";

export const useRequestMintUrls = (mainMintUrl: string): string[] => {
  const allowTestMints = useAtomValue(allowTestMintsAtom);
  const defaultMintUrl = useDefaultMintUrl();
  const rows = useAtomValue(mintInfoDedupedAtom);
  return useMemo(
    () =>
      requestMintUrls({
        allowTestMints,
        defaultMintUrl,
        mainMintUrl,
        mintUrls: rows.map((e) => e.canonicalUrl),
      }),
    [allowTestMints, defaultMintUrl, mainMintUrl, rows],
  );
};
