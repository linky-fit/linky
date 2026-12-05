import {
  resolveNip05Input as resolveNip05InputVia,
  resolveVerifiedNip05Identifier as resolveVerifiedNip05IdentifierVia,
} from "@linky-fit/linky-core/utils/nostrNip05";
import { isNativePlatform } from "../platform/runtime";

export {
  DEFAULT_NIP05_DOMAIN,
  getDefaultNip05IdentifierFromAddress,
  getProfileNip05,
  isNpubDefaultNip05,
  parseNip05IdentifierInput,
} from "@linky-fit/linky-core/utils/nostrNip05";

const proxyOrigin = () => (isNativePlatform() ? "https://app.linky.fit" : "");

export const resolveNip05Input = (
  value: string,
  options?: { signal?: AbortSignal },
) => resolveNip05InputVia(value, { ...options, proxyOrigin: proxyOrigin() });

export const resolveVerifiedNip05Identifier = (
  value: string,
  expectedNpub: string,
  options?: { signal?: AbortSignal },
) =>
  resolveVerifiedNip05IdentifierVia(value, expectedNpub, {
    ...options,
    proxyOrigin: proxyOrigin(),
  });
