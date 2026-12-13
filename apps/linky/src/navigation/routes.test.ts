import { createHash } from "node:crypto";
import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { parsePubkey } from "@linky-fit/linkstr";
import { createId } from "@linky-fit/linksync";
import { buildCashuToken } from "@linky-fit/linky-core/testing/cashuToken";
import { describe, expect, it } from "vitest";
import { legacyHashRedirect } from "./legacyHash";
import {
  destinationKinds,
  isSaltedId,
  paramId,
  pathOf,
  routes,
  type Destination,
  type DestinationKind,
} from "./routes";

const npub = "npub180cvv07tjdrrgpa0j7j7tmnyl2yr6yr7l8j4s3evf6u64th6gkwsyjh6w6";
const pubkey = parsePubkey(npub);
if (pubkey === null) throw new Error("bad test pubkey");
const salt = "device-salt";
const token = buildCashuToken();
const spd = "SPD*1.0*ACC:CZ6508000000192000145399*AM:450.00*MSG:RENT";
const inv =
  "lnbc10u1pjexamplepp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypq";

const paramSamples: ReadonlyArray<Destination> = [
  { kind: "contact", id: createId<"Contact">() },
  { kind: "contactEdit", id: createId<"Contact">() },
  { kind: "contactPay", id: createId<"Contact">() },
  { kind: "chat", id: `unknown:${pubkey}` },
  { kind: "bankPaymentOffer", id: createId<"Contact">(), offerId: spd },
  {
    kind: "sharedListing",
    id: { author: pubkey, listingId: "garden chairs/../one" },
    messageId: createId<"Message">(),
  },
  { kind: "transaction", id: createId<"Transaction">() },
  { kind: "recurringPayment", id: createId<"RecurringPayment">() },
  { kind: "recurringPaymentEdit", id: createId<"RecurringPayment">() },
  { kind: "onchainTransfer", id: createId<"OnchainTransfer">() },
  { kind: "listingEdit", id: createId<"Listing">() },
  { kind: "listing", id: { author: pubkey, listingId: "my listing%" } },
  { kind: "mint", id: "https://mint.example/a b/%2F~x?y=1&z=ž#frag" },
  { kind: "nostrRelay", id: "wss://relay.example/nostr?token=s3cret" },
  { kind: "evoluServer", id: " wss://evolu.example:4000/x " },
  { kind: "cashuToken", id: createId<"CashuOperation">() },
];

const textsOf = (v: unknown): ReadonlyArray<string> =>
  typeof v === "string"
    ? [v, v.trim()]
    : typeof v === "object" && v !== null
      ? Object.values(v).flatMap(textsOf)
      : [];

describe("routes", () => {
  it("salts every param across all destinations, keys paramId by salt, and matches app/(app) files", () => {
    const paramKinds = destinationKinds.filter(
      (k) => Object.keys(routes[k].params).length > 0,
    );
    expect(paramSamples.map((d) => d.kind).sort()).toEqual(
      [...paramKinds].sort(),
    );
    for (const sample of paramSamples) {
      const dest: Readonly<Record<string, unknown>> = sample;
      const pattern = routes[sample.kind].pattern.split("/");
      const segs = pathOf(sample, salt).split("/");
      expect(segs).toHaveLength(pattern.length);
      pattern.forEach((part, i) => {
        const seg = segs[i] ?? "";
        if (!part.startsWith("[")) return expect(seg).toBe(part);
        expect(seg).toSatisfy(isSaltedId);
        for (const text of textsOf(dest[part.slice(1, -1)]))
          for (let k = 0; k + 8 <= text.length; k++)
            expect(seg).not.toContain(text.slice(k, k + 8));
      });
    }
    const relay = "wss://relay.damus.io";
    expect(paramId("nostrRelay", "id", relay, "a")).toBe(
      paramId("nostrRelay", "id", relay, "a"),
    );
    expect(paramId("nostrRelay", "id", relay, "a")).not.toBe(
      paramId("nostrRelay", "id", relay, "b"),
    );
    expect(paramId("nostrRelay", "id", relay, "a")).not.toBe(
      createHash("sha256").update(relay).digest("hex").slice(0, 16),
    );

    const dir = join(import.meta.dirname, "../../app/(app)");
    const files = readdirSync(dir, { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith(".tsx") && !f.includes("_layout"))
      .map((f) =>
        `/${relative(dir, join(dir, f))}`
          .replace(/\.tsx$/, "")
          .replace(/\/\([^)]+\)/g, "")
          .replace(/\/index$/, ""),
      );
    expect([...files].sort()).toEqual(
      destinationKinds.map((k: DestinationKind) => routes[k].pattern).sort(),
    );
  });
});

describe("legacyHashRedirect", () => {
  it.each([
    "#nostrconnect://abc?relay=wss%3A%2F%2Frelay.example&secret=s3cret",
    `#${token}`,
    `#wallet?token=${token}`,
    "#payinvoice/lnbc10u1pjexample",
    "#__proto__",
  ])("leaves command %s alone", (hash) => {
    expect(
      legacyHashRedirect(`https://app.linky.fit/${hash}`, salt),
    ).toBeNull();
  });

  it("never leaks hostile values into any redirected path", () => {
    const staticSegs = new Set(
      destinationKinds.flatMap((k) =>
        routes[k].pattern.split("/").filter((pt) => !pt.startsWith("[")),
      ),
    );
    const shapes = [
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
    for (const shape of shapes) {
      const count = shape.split("{}").length - 1;
      for (let pos = 0; pos < count; pos++)
        for (const val of [
          "https://mint.example/wallet/a b?token=s3cret#x",
          spd,
          token,
          inv,
        ])
          for (const written of [val, encodeURIComponent(val)]) {
            let idx = 0;
            const hash = `#${shape.replaceAll("{}", () => (idx++ === pos ? written : shape.startsWith("collaboration/listings/{}/") && idx === 1 ? npub : "plain-1"))}`;
            const path = legacyHashRedirect(
              `https://app.linky.fit/${hash}`,
              salt,
            );
            if (path === null) continue;
            for (const seg of path.split("/").filter(Boolean))
              expect(
                staticSegs.has(seg) || isSaltedId(seg),
                `${seg} of ${hash}`,
              ).toBe(true);
            for (const text of [val.trim(), encodeURIComponent(val.trim())])
              expect(path).not.toContain(text);
          }
    }
  });
});
