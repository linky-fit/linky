import { authTemplate, createNonce } from "@linky-fit/linkauth";
import type { LinkauthLogin } from "@linky-fit/linkauth/signer";
import { makeIdentity } from "@linky-fit/linkstr/testing";

export const SHOP = "https://shop.example";
export const CALLBACK_URL = `${SHOP}/login/done`;
export const NONCE = createNonce();
export const SITE_PUBKEY = makeIdentity().pubkey;
export const SITE_RELAYS = ["wss://relay.shop.example"];
export const linkauthFragment = (o: { cb?: string; origin?: string } = {}) =>
  `linkauth?${new URLSearchParams({ o: o.origin ?? SHOP, n: NONCE, ...(o.cb === undefined ? {} : { cb: o.cb }) })}`;
const verified = (delivery: LinkauthLogin["delivery"]): LinkauthLogin => ({
  audience: SHOP,
  nonce: NONCE,
  template: authTemplate({ audience: SHOP, nonce: NONCE }),
  domain: {
    name: "Shop",
    icon: `${SHOP}/icon.png`,
    pubkey: SITE_PUBKEY,
    relays: SITE_RELAYS,
  },
  delivery,
});
export const callbackLogin = (): LinkauthLogin =>
  verified({ kind: "callback", url: CALLBACK_URL });
export const nostrLogin = (): LinkauthLogin =>
  verified({ kind: "nostr", pubkey: SITE_PUBKEY, relays: SITE_RELAYS });
