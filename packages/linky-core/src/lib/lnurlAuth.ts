import * as lnurl from "@linky-fit/linkshu";
import { signLnurlAuthChallenge } from "@linky-fit/identity";
import { identityFromNsec } from "@linky-fit/linkstr";
import { hexToBytes } from "@noble/hashes/utils.js";
import { lnurlProxyFallback } from "./lnurlPay";
export { parseLnurlAuthTarget } from "@linky-fit/linkshu";
export type { LnurlAuthAction, LnurlAuthPreview } from "@linky-fit/linkshu";

/** Signs the challenge with the domain's linking key; the callback falls back to the LNURL proxy at the origin `proxyOrigin` returns when it is needed. */
export const submitLnurlAuth = async ({
  nsec,
  preview,
  proxyOrigin,
}: {
  nsec: string;
  preview: lnurl.LnurlAuthPreview;
  proxyOrigin: () => string | null;
}): Promise<void> => {
  const identity = identityFromNsec(nsec);
  if (!identity) throw new Error("LNURL-auth needs an unlocked identity");

  await lnurl.submitLnurlAuth(
    {
      preview,
      sign: ({ challengeHex, domain }) =>
        signLnurlAuthChallenge({
          challenge: hexToBytes(challengeHex),
          domain,
          nostrSecretKey: identity.secretKey,
        }),
    },
    (url) => lnurlProxyFallback(proxyOrigin())(url),
  );
};
