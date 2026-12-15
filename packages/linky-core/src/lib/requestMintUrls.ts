import { isHiddenTestMint, normalizeMintUrl } from "../utils/mint";

/** The user's mints a payment request offers the payer, the default mint first. */
export const requestMintUrls = ({
  allowTestMints,
  defaultMintUrl,
  mintUrls,
}: {
  readonly allowTestMints: boolean;
  readonly defaultMintUrl: string | null;
  readonly mintUrls: ReadonlyArray<string>;
}): string[] => {
  const defaultMint = normalizeMintUrl(defaultMintUrl);
  return [
    ...new Set(
      [defaultMint, ...mintUrls.map(normalizeMintUrl)].filter(
        (mint) => mint && !isHiddenTestMint(mint, allowTestMints),
      ),
    ),
  ];
};
