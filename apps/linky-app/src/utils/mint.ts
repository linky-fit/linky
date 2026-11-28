import {
  FALLBACK_PRODUCTION_MINT_URL,
  isHiddenTestMint,
  PRODUCTION_MINTS,
} from "@linky-fit/linky-core/utils/mint";
import { envMainMintUrl } from "../platform/buildEnv";

const configuredMainMintUrl = (envMainMintUrl ?? "").trim();

export const MAIN_MINT_URL =
  configuredMainMintUrl || FALLBACK_PRODUCTION_MINT_URL;

export const PRESET_MINTS = configuredMainMintUrl
  ? [configuredMainMintUrl]
  : [
      PRODUCTION_MINTS[0],
      "https://testnut.cashu.space",
      ...PRODUCTION_MINTS.slice(1),
    ];

/**
 * The default mint the wallet uses. A hidden test mint (or no stored choice
 * while the build's main mint is one) falls back to the first production mint;
 * the stored preference is left as is.
 */
export const effectiveDefaultMintUrl = (
  storedMintUrl: string | null,
  allowTestMints: boolean,
): string | null =>
  isHiddenTestMint(storedMintUrl ?? MAIN_MINT_URL, allowTestMints)
    ? FALLBACK_PRODUCTION_MINT_URL
    : storedMintUrl;
