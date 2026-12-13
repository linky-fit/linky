import { signLnurlAuthChallenge } from "@linky-fit/identity";
import * as lnurl from "@linky-fit/linkshu";
import { identityFromNsec } from "@linky-fit/linkstr";
import { hexToBytes } from "@noble/hashes/utils.js";
import { lnurlProxyFallback } from "./lnurlPay";
export {
  parseLnurlAuthTarget,
  type LnurlAuthAction,
  type LnurlAuthPreview,
} from "@linky-fit/linkshu";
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
