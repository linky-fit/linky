import { createIdFromString } from "@linky-fit/linksync";
import type { CashuTokenId } from "@linky-fit/linksync/evolu";

/** The id a token text maps to; transaction details reference tokens by it. */
export const createCashuTokenId = (token: string): CashuTokenId =>
  createIdFromString<"CashuToken">(token.trim());
