import { parsePubkey } from "@linky-fit/linkstr";
import { createId } from "@linky-fit/linksync";
import { buildCashuToken } from "@linky-fit/linky-core/testing/cashuToken";
import { describe, expect, it } from "vitest";
import { legacyHashRedirect } from "./legacyHash";
import { listingKey, pathOf, serviceUrlId, type ServiceKind } from "./routes";
import { saltedId } from "./saltedId";

const npub = "npub180cvv07tjdrrgpa0j7j7tmnyl2yr6yr7l8j4s3evf6u64th6gkwsyjh6w6";
const pubkey = parsePubkey(npub);
if (pubkey === null) throw new Error("bad test npub");
const contactId = createId<"Contact">();
const recurringId = createId<"RecurringPayment">();
const transferId = createId<"OnchainTransfer">();
const transactionId = createId<"Transaction">();
const tokenId = createId<"CashuOperation">();
const listingId = createId<"Listing">();
const messageId = createId<"Message">();
const token = buildCashuToken();
const salt = "device-salt";
const spdPayload = "SPD*1.0*ACC:CZ6508000000192000145399*AM:450.00*MSG:RENT";

/** Every hash shape the Vite app's `parseRouteFromHash` reads, and where it lands. */
const routes: ReadonlyArray<readonly [string, string]> = [
  ["#", "/contacts"],
  ["#contacts", "/contacts"],
  ["#settings", "/settings"],
  ["#settings/language", "/settings/language"],
  ["#settings/appearance", "/settings/appearance"],
  ["#settings/units", "/settings/units"],
  ["#settings/tutorial", "/settings/tutorial"],
  ["#settings/support", "/settings/support"],
  ["#settings/whats-new", "/settings/whats-new"],
  ["#settings/blocked", "/settings/blocked"],
  ["#settings/receive-method", "/settings/receive-method"],
  ["#settings/master-keys", "/settings/master-keys"],
  ["#settings/nostr-identity", "/settings/nostr-identity"],
  ["#proxy", "/proxy"],
  ["#settings/proxy-payments", "/proxy"],
  ["#collaboration", "/collaboration"],
  ["#collaboration/cash", "/collaboration/cash"],
  ["#collaboration/listings", "/collaboration/listings"],
  ["#collaboration/listings/new", "/collaboration/listings/new"],
  [
    `#collaboration/listings/${npub}/my%20listing`,
    `/collaboration/listing/${saltedId(listingKey(pubkey, "my listing"), salt)}`,
  ],
  [
    `#collaboration/listings/${npub}/l1/m/${messageId}`,
    `/collaboration/listing/${saltedId(listingKey(pubkey, "l1"), salt)}/m/${messageId}`,
  ],
  ["#collaboration/listings/not-an-npub/l1", "/collaboration/listings"],
  [`#collaboration/listings/${npub}/l1/m/not-an-id`, "/collaboration/listings"],
  [
    `#collaboration/listings/${listingId}`,
    `/collaboration/listings/${listingId}`,
  ],
  ["#advanced", "/advanced"],
  ["#advanced/auto-pay-limit", "/advanced/auto-pay-limit"],
  ["#advanced/inspector", "/advanced/inspector"],
  ["#advanced/inspector/timeline", "/advanced/inspector/timeline"],
  ["#advanced/push-debug", "/advanced/push-debug"],
  ["#advanced/mints", "/advanced/mints"],
  ["#advanced/mints/new", "/advanced/mints/new"],
  ["#profile", "/profile"],
  ["#profile/edit", "/profile/edit"],
  ["#profile/claim-lightning", "/profile/edit"],
  ["#wallet", "/wallet"],
  ["#wallet/history", "/wallet/history"],
  [
    `#wallet/transactions/${transactionId}`,
    `/wallet/transactions/${transactionId}`,
  ],
  ["#wallet/transactions/tx%2F1", "/wallet/history"],
  ["#wallet/recurring/new", "/wallet/recurring/new"],
  [`#wallet/recurring/${recurringId}`, `/wallet/recurring/${recurringId}`],
  ["#wallet/recurring/not-an-id/edit", "/wallet/history"],
  [
    `#wallet/recurring/${recurringId}/edit`,
    `/wallet/recurring/${recurringId}/edit`,
  ],
  ["#wallet/topup", "/wallet/topup"],
  ["#wallet/topup/no-amount", "/wallet/topup/no-amount"],
  ["#wallet/topup/invoice", "/wallet/topup/invoice"],
  ["#wallet/onchain/send", "/wallet/onchain/send"],
  ["#wallet/onchain/receive", "/wallet/onchain/receive"],
  [`#wallet/onchain/${transferId}`, `/wallet/onchain/${transferId}`],
  ["#wallet/pay", "/wallet/pay"],
  ["#wallet/bank-payment/new", "/wallet/bank-payment/new"],
  ["#wallet/tokens", "/wallet/tokens"],
  ["#wallet/tokens/proofs", "/wallet/tokens/proofs"],
  ["#wallet/token/new", "/wallet/token/new"],
  ["#wallet/token/emit", "/wallet/token/emit"],
  [`#wallet/token/${tokenId}`, `/wallet/token/${tokenId}`],
  ["#wallet/token/not-an-id", "/wallet/tokens"],
  ["#nostr-relays", "/nostr-relays"],
  ["#nostr-relay/new", "/nostr-relay/new"],
  ["#advanced/chat-storage", "/advanced/chat-storage"],
  ["#evolu-servers", "/evolu-servers"],
  ["#evolu-current-data", "/evolu-current-data"],
  ["#evolu-data", "/evolu-current-data"],
  ["#evolu-history-data", "/evolu-history-data"],
  ["#evolu-server/new", "/evolu-server/new"],
  [`#chat/${contactId}`, `/chat/${contactId}`],
  [
    `#chat/${contactId}/bank-payment-offer/offer-1`,
    `/chat/${contactId}/bank-payment-offer/${saltedId("offer-1", salt)}`,
  ],
  [`#chat/unknown%3A${pubkey}`, `/chat/${saltedId(`unknown:${pubkey}`, salt)}`],
  [
    `#chat/unknown%3A${pubkey.toUpperCase()}/bank-payment-offer/offer-1`,
    `/chat/${saltedId(`unknown:${pubkey}`, salt)}`,
  ],
  ["#chat/unknown%3Aabc/bank-payment-offer/offer-1", "/contacts"],
  ["#chat/0123456789abcdef", "/contacts"],
  ["#chat/%E2%82", "/contacts"],
  [`#chat/not-an-id/bank-payment-offer/${spdPayload}`, "/contacts"],
  ["#contact/new", "/contact/new"],
  [`#contact/${contactId}`, `/contact/${contactId}`],
  [`#contact/${contactId}/edit`, `/contact/${contactId}/edit`],
  [`#contact/${contactId}/pay`, `/contact/${contactId}/pay`],
  ["#contact/not-an-id", "/contacts"],
  ["#contact/not-an-id/edit", "/contacts"],
];

/** Fragments that are commands or carry payment details: none of them is a route. */
const commands: ReadonlyArray<string> = [
  `#add/${npub}`,
  "#linkauth?o=https%3A%2F%2Fsite.example&n=nonce",
  "#nostrconnect://abc?relay=wss%3A%2F%2Frelay.example&secret=s3cret",
  "#nostrconnect%3A%2F%2Fabc%3Fsecret%3Ds3cret",
  `#${token}`,
  `#wallet?token=${token}`,
  `#chat/${token}`,
  `#chat/${contactId}?notificationOpen=%7B%22route%22%3A1%7D`,
  "#wallet/onchain/send?address=bc1qxyz&amount=1000",
  `#wallet/recurring/new?contact=${contactId}&amount=21`,
  "#wallet/bank-payment/SPD*1.0*ACC:CZ6508000000192000145399*AM:450.00",
  "#wallet/bank-payment/SPD*1.0*ACC:CZ6508000000192000145399/edit",
  "#payinvoice/lnbc10u1pjexample",
  "#payln/alice%40example.com",
  "#payln/alice@example.com",
  "#nowhere",
  "#collaboration/listing/0123456789abcdef",
  "#constructor",
  "#__proto__",
  "#toString",
];

/** Service links, whose whole tail is one URL, and the URL they name. */
const services: ReadonlyArray<readonly [string, ServiceKind, string]> = [
  [
    "#advanced/mint/https%3A%2F%2Fmint.example%2Fcashu",
    "mint",
    "https://mint.example/cashu",
  ],
  [
    "#advanced/mint/https://mint.example/cashu/",
    "mint",
    "https://mint.example/cashu",
  ],
  [
    "#nostr-relay/wss%3A%2F%2Frelay.example%2F%3Ftoken%3Ds3cret",
    "nostrRelay",
    "wss://relay.example/?token=s3cret",
  ],
  [
    "#nostr-relay/wss://relay.example/nostr",
    "nostrRelay",
    "wss://relay.example/nostr",
  ],
  [
    "#evolu-server/wss%3A%2F%2Fevolu.example",
    "evoluServer",
    "wss://evolu.example",
  ],
];

describe("legacyHashRedirect", () => {
  it.each(services)(
    "maps %s to its URL's digest, keeping the URL out of the path",
    (hash, kind, url) => {
      const path = legacyHashRedirect(`https://app.linky.fit/${hash}`, salt);
      expect(path).toBe(pathOf({ kind, id: serviceUrlId(kind, url, salt) }));
      expect(path).not.toMatch(/example|token|s3cret/);
    },
  );

  it.each([
    [`#chat/${contactId}/bank-payment-offer/${spdPayload}`, "SPD", "CZ65"],
    [
      `#chat/${contactId}/bank-payment-offer/${encodeURIComponent(spdPayload)}`,
      "SPD",
      "CZ65",
    ],
    [`#chat/unknown%3A${pubkey}`, pubkey, "unknown"],
    [`#collaboration/listings/${npub}/garden-chairs`, npub, "garden"],
    [
      `#collaboration/listings/${npub}/garden-chairs/m/${messageId}`,
      npub,
      "garden",
    ],
  ])("maps %s to a path holding none of its values", (hash, ...values) => {
    const path = legacyHashRedirect(`https://app.linky.fit/${hash}`, salt);
    expect(path).toMatch(/\/[0-9a-f]{16}(\/m\/[\w-]+)?$/);
    for (const value of [...values, pubkey]) expect(path).not.toContain(value);
  });

  it.each(routes)("maps %s to %s", (hash, path) => {
    expect(legacyHashRedirect(`https://app.linky.fit/${hash}`, salt)).toBe(
      path,
    );
  });

  it.each(commands)("leaves %s alone", (hash) => {
    expect(
      legacyHashRedirect(`https://app.linky.fit/${hash}`, salt),
    ).toBeNull();
  });

  it("maps only a hash on the bare root URL", () => {
    expect(legacyHashRedirect("https://app.linky.fit/", salt)).toBeNull();
    expect(
      legacyHashRedirect("https://app.linky.fit/wallet#contacts", salt),
    ).toBeNull();
    expect(
      legacyHashRedirect("https://app.linky.fit/?x=1#contacts", salt),
    ).toBeNull();
  });
});
