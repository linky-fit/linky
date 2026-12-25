import { id, IdBytes, idBytesToId, utf8ToBytes } from "@evolu/common";
import { createIdFromString } from "@linky-fit/linksync";
import type { CashuTokenId } from "@linky-fit/linksync/evolu";
import { boundedMemo } from "../utils/boundedMemo";

type CreateHash = (algorithm: "sha256") => {
  update(data: Uint8Array): { digest(): Uint8Array };
};

const isCreateHash = (value: unknown): value is CreateHash =>
  typeof value === "function";

const tokenIdType = id("CashuToken");

// react-native-quick-crypto installs OpenSSL's createHash on globalThis.crypto, several times faster on Hermes than
// Evolu's pure JS; the web falls back to that. Stored rows name these ids, so both ways give the same one.
const tokenIdFor = (token: string): CashuTokenId => {
  const createHash: unknown = Reflect.get(globalThis.crypto, "createHash");
  if (!isCreateHash(createHash)) return createIdFromString<"CashuToken">(token);
  const digest = createHash("sha256").update(utf8ToBytes(token)).digest();
  return tokenIdType.orThrow(
    idBytesToId(IdBytes.orThrow(Uint8Array.from(digest.subarray(0, 16)))),
  );
};

const tokenIdMemo = boundedMemo(tokenIdFor, Infinity);

/** The id a token text maps to; transaction details reference tokens by it. */
export const createCashuTokenId = (token: string): CashuTokenId =>
  tokenIdMemo(token.trim());
