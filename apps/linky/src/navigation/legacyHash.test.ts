import { parsePubkey } from "@linky-fit/linkstr";
import { createId } from "@linky-fit/linksync";
import { buildCashuToken } from "@linky-fit/linky-core/testing/cashuToken";
import { describe, expect, it } from "vitest";
import { legacyHashRedirect } from "./legacyHash";
import {
  destinationKinds,
  pathOf,
  routes as destinations,
  type Destination,
} from "./routes";
import { isSaltedId, saltedId } from "./saltedId";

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
const invoice =
  "lnbc10u1pjexamplepp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypq";
const at = (destination: Destination) => pathOf(destination, salt);
const salted = (text: string) => saltedId(text, salt);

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
    `#collaboration/listings/${npub}/my%20listing%20`,
    at({ kind: "listing", id: { author: pubkey, listingId: "my listing" } }),
  ],
  [
    `#collaboration/listings/${pubkey}/l1/m/${messageId}`,
    at({
      kind: "sharedListing",
      id: { author: pubkey, listingId: "l1" },
      messageId,
    }),
  ],
  ["#collaboration/listings/not-an-npub/l1", "/collaboration"],
  [`#collaboration/listings/${npub}/l1/m/%20`, "/collaboration"],
  [
    `#collaboration/listings/${listingId}`,
    at({ kind: "listingEdit", id: listingId }),
  ],
  ["#advanced", "/advanced"],
  ["#advanced/auto-pay-limit", "/advanced/auto-pay-limit"],
  ["#advanced/inspector", "/advanced/inspector"],
  ["#advanced/inspector/timeline", "/advanced/inspector/timeline"],
  ["#advanced/push-debug", "/advanced/push-debug"],
  ["#advanced/mints", "/advanced/mints"],
  ["#advanced/mints/new", "/advanced/mints/new"],
  [
    "#advanced/mint/https%3A%2F%2FMINT.example%2Fcashu%2F",
    at({ kind: "mint", id: "https://mint.example/cashu" }),
  ],
  [
    "#advanced/mint/https://mint.example/cashu",
    at({ kind: "mint", id: "https://mint.example/cashu" }),
  ],
  ["#advanced/mint/%20", "/settings"],
  ["#profile", "/profile"],
  ["#profile/edit", "/profile/edit"],
  ["#profile/claim-lightning", "/profile/edit"],
  ["#wallet", "/wallet"],
  ["#wallet/history", "/wallet/history"],
  [
    `#wallet/transactions/${transactionId}`,
    at({ kind: "transaction", id: transactionId }),
  ],
  ["#wallet/transactions/tx%2F1", `/wallet/transactions/${salted("tx/1")}`],
  ["#wallet/transactions/%E2%82", "/wallet"],
  ["#wallet/recurring/new", "/wallet/recurring/new"],
  [
    `#wallet/recurring/${recurringId}`,
    at({ kind: "recurringPayment", id: recurringId }),
  ],
  [
    `#wallet/recurring/${recurringId}/edit`,
    at({ kind: "recurringPaymentEdit", id: recurringId }),
  ],
  ["#wallet/topup", "/wallet/topup"],
  ["#wallet/topup/no-amount", "/wallet/topup/no-amount"],
  ["#wallet/topup/invoice", "/wallet/topup/invoice"],
  ["#wallet/onchain/send", "/wallet/onchain/send"],
  ["#wallet/onchain/receive", "/wallet/onchain/receive"],
  [
    `#wallet/onchain/${transferId}`,
    at({ kind: "onchainTransfer", id: transferId }),
  ],
  ["#wallet/pay", "/wallet/pay"],
  ["#wallet/bank-payment/new", "/wallet/bank-payment/new"],
  ["#wallet/tokens", "/wallet/tokens"],
  ["#wallet/tokens/proofs", "/wallet/tokens/proofs"],
  ["#wallet/token/new", "/wallet/token/new"],
  ["#wallet/token/emit", "/wallet/token/emit"],
  [`#wallet/token/${tokenId}`, at({ kind: "cashuToken", id: tokenId })],
  ["#nostr-relays", "/nostr-relays"],
  ["#nostr-relay/new", "/nostr-relay/new"],
  [
    "#nostr-relay/wss%3A%2F%2Frelay.example%2F%3Ftoken%3Ds3cret",
    at({ kind: "nostrRelay", id: "wss://relay.example/?token=s3cret" }),
  ],
  [
    "#nostr-relay/wss://relay.example/nostr",
    at({ kind: "nostrRelay", id: "wss://relay.example/nostr" }),
  ],
  ["#advanced/chat-storage", "/advanced/chat-storage"],
  ["#evolu-servers", "/evolu-servers"],
  ["#evolu-current-data", "/evolu-current-data"],
  ["#evolu-data", "/evolu-current-data"],
  ["#evolu-history-data", "/evolu-history-data"],
  ["#evolu-server/new", "/evolu-server/new"],
  [
    "#evolu-server/wss%3A%2F%2Fevolu.example",
    at({ kind: "evoluServer", id: "wss://evolu.example" }),
  ],
  [`#chat/${contactId}`, at({ kind: "chat", id: contactId })],
  [
    `#chat/${contactId}/bank-payment-offer/%20offer-1%20`,
    at({ kind: "bankPaymentOffer", id: contactId, offerId: "offer-1" }),
  ],
  [
    `#chat/${contactId}/bank-payment-offer/%20`,
    at({ kind: "chat", id: contactId }),
  ],
  [`#chat/unknown%3A${pubkey}`, at({ kind: "chat", id: `unknown:${pubkey}` })],
  [
    `#chat/unknown%3A${pubkey.toUpperCase()}/bank-payment-offer/offer-1`,
    at({ kind: "chat", id: `unknown:${pubkey}` }),
  ],
  ["#chat/unknown%3Aabc/bank-payment-offer/offer-1", "/contacts"],
  ["#chat/%E2%82", "/contacts"],
  ["#contact/new", "/contact/new"],
  [`#contact/${contactId}`, at({ kind: "contact", id: contactId })],
  [`#contact/${contactId}/edit`, at({ kind: "contactEdit", id: contactId })],
  [`#contact/${contactId}/pay`, at({ kind: "contactPay", id: contactId })],
  ["#contact/%20/edit", "/contacts"],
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
  "#constructor",
  "#__proto__",
  "#toString",
];

/** Every hash shape the Vite app reads a value from, `{}` marking each value. */
const valueShapes: ReadonlyArray<string> = [
  "contact/{}",
  "contact/{}/edit",
  "contact/{}/pay",
  "chat/{}",
  "chat/{}/bank-payment-offer/{}",
  "chat/unknown:{}",
  "wallet/transactions/{}",
  "wallet/recurring/{}",
  "wallet/recurring/{}/edit",
  "wallet/onchain/{}",
  "wallet/token/{}",
  "wallet/bank-payment/{}",
  "wallet/bank-payment/{}/edit",
  "wallet/onchain/send?address={}&amount={}",
  "collaboration/listings/{}",
  "collaboration/listings/{}/{}",
  "collaboration/listings/{}/{}/m/{}",
  "advanced/mint/{}",
  "nostr-relay/{}",
  "evolu-server/{}",
  "payinvoice/{}",
  "payln/{}",
];

const hostileValues: ReadonlyArray<string> = [
  "https://mint.example/wallet/a b?token=s3cret#x",
  spdPayload,
  npub,
  token,
  invoice,
  "..",
  createId<"Contact">(),
  "0123456789abcdef",
  "  offer-1  ",
];

/** A valid value for every other position, so the hostile one is what the redirect reads. */
const benign = (shape: string, index: number) =>
  shape.startsWith("collaboration/listings/{}/") && index === 0
    ? npub
    : "plain-1";

const staticSegments = new Set(
  destinationKinds.flatMap((kind) =>
    destinations[kind].pattern
      .split("/")
      .filter((part) => !part.startsWith("[")),
  ),
);

const fill = (shape: string, values: ReadonlyArray<string>) => {
  let index = 0;
  return shape.replaceAll("{}", () => values[index++] ?? "");
};

const hostileHashes = valueShapes.flatMap((shape) => {
  const positions = shape.split("{}").length - 1;
  return Array.from({ length: positions }, (_, position) =>
    hostileValues.flatMap((value) =>
      [value, encodeURIComponent(value)].map((written) => ({
        hash: `#${fill(
          shape,
          Array.from({ length: positions }, (_, index) =>
            index === position ? written : benign(shape, index),
          ),
        )}`,
        value,
      })),
    ),
  ).flat();
});

describe("legacyHashRedirect", () => {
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

  it.each(hostileHashes)(
    "copies nothing of the value in $hash",
    ({ hash, value }) => {
      const path = legacyHashRedirect(`https://app.linky.fit/${hash}`, salt);
      if (path === null) return;
      for (const segment of path.split("/").filter(Boolean))
        expect(
          staticSegments.has(segment) || isSaltedId(segment),
          `segment ${segment}`,
        ).toBe(true);
      for (const text of [value.trim(), encodeURIComponent(value.trim())])
        expect(path).not.toContain(text);
    },
  );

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
