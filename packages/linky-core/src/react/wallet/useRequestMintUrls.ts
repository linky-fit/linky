import { useSetting } from "../useLinksync";
import React from "react";
import { requestMintUrls } from "../../lib/requestMintUrls";
import { useIsMintDeleted } from "./useMintInfo";
import { useAllowTestMints } from "./useAllowTestMints";
import { useDefaultMintUrl } from "./useDefaultMint";

/** The mints a payment request offers. */
export const useRequestMintUrls = (): string[] => {
  const { allowTestMints } = useAllowTestMints();
  const defaultMintUrl = useDefaultMintUrl();
  const accepted = useSetting("acceptedMints");
  const isDeleted = useIsMintDeleted();
  return React.useMemo(
    () =>
      requestMintUrls({
        allowTestMints,
        defaultMintUrl,
        mintUrls: accepted?.filter((url) => !isDeleted(url)) ?? [],
      }),
    [allowTestMints, defaultMintUrl, accepted, isDeleted],
  );
};
