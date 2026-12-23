import { createIdFromString } from "@linky-fit/linksync";
import type { CashuTokenId } from "@linky-fit/linksync/evolu";
import { boundedMemo } from "../utils/boundedMemo";

const tokenIdMemo = boundedMemo(
  (trimmed: string): CashuTokenId => createIdFromString<"CashuToken">(trimmed),
  20_000,
);

/** The id a token text maps to; transaction details reference tokens by it. */
export const createCashuTokenId = (token: string): CashuTokenId =>
  tokenIdMemo(token.trim());
