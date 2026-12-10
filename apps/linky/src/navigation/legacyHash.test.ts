import { parsePubkey } from "@linky-fit/linkstr";
import { buildCashuToken } from "@linky-fit/linky-core/testing/cashuToken";
import { describe, expect, it } from "vitest";
import { legacyHashRedirect } from "./legacyHash";
import { destinationKinds, routes as destinations } from "./routes";
import { isSaltedId } from "./saltedId";

const npub = "npub180cvv07tjdrrgpa0j7j7tmnyl2yr6yr7l8j4s3evf6u64th6gkwsyjh6w6";
const pubkey = parsePubkey(npub);
if (pubkey === null) throw new Error("bad test npub");
const token = buildCashuToken();
const salt = "device-salt";
const spdPayload = "SPD*1.0*ACC:CZ6508000000192000145399*AM:450.00*MSG:RENT";
const invoice =
  "lnbc10u1pjexamplepp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypq";

/** Fragments that are commands or carry payment details: none of them is a route. */
const commands: ReadonlyArray<string> = [
  "#nostrconnect://abc?relay=wss%3A%2F%2Frelay.example&secret=s3cret",
  `#${token}`,
  `#wallet?token=${token}`,
  "#payinvoice/lnbc10u1pjexample",
  "#__proto__",
];

/** Every hash shape the Vite app reads a value from, `{}` marking each value. */
const valueShapes: ReadonlyArray<string> = [
  "contact/{}",
  "chat/{}/bank-payment-offer/{}",
  "chat/unknown:{}",
  "wallet/transactions/{}",
  "wallet/bank-payment/{}",
  "wallet/onchain/send?address={}&amount={}",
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
  token,
  invoice,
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
  it.each(commands)("leaves %s alone", (hash) => {
    expect(
      legacyHashRedirect(`https://app.linky.fit/${hash}`, salt),
    ).toBeNull();
  });

  it("copies nothing of a hostile value into any redirected path", () => {
    for (const { hash, value } of hostileHashes) {
      const path = legacyHashRedirect(`https://app.linky.fit/${hash}`, salt);
      if (path === null) continue;
      for (const segment of path.split("/").filter(Boolean))
        expect(
          staticSegments.has(segment) || isSaltedId(segment),
          `segment ${segment} of ${hash}`,
        ).toBe(true);
      for (const text of [value.trim(), encodeURIComponent(value.trim())])
        expect(path).not.toContain(text);
    }
  });
});
