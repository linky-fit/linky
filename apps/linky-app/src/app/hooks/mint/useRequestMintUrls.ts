import { useRequestMintUrls as useCoreRequestMintUrls } from "@linky-fit/linky-core/react/wallet/useRequestMintUrls";
import { MAIN_MINT_URL } from "../../../utils/mint";

/** The mints a payment request offers, with the build's mint standing in for an unchosen default. */
export const useRequestMintUrls = (): string[] =>
  useCoreRequestMintUrls(MAIN_MINT_URL);
