import { createHash } from "node:crypto";
import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { createId } from "@linky-fit/linksync";
import { parsePubkey } from "@linky-fit/linkstr";
import { describe, expect, it } from "vitest";
import {
  decodeSegment,
  destinationFromParams,
  destinationKinds,
  destinationOfPath,
  encodeSegment,
  isTab,
  listingKey,
  pathOf,
  routes,
  serviceUrlId,
  upOf,
  type Destination,
  type DestinationKind,
} from "./routes";
import { saltedId } from "./saltedId";

const pubkey = parsePubkey(
  "3bf0c63fcb93463407af97a5e5ee64fa883d107ef9e558472c4eb9aaaefa459d",
);
if (pubkey === null) throw new Error("bad test pubkey");

const salt = "device-salt";

const awkward = "https://mint.example/a b/%2F~x?y=1&z=ž#frag";

/** One destination of every kind, with values that stress the segment encoding. */
const samples: { [K in DestinationKind]: Destination & { kind: K } } = {
  contacts: { kind: "contacts" },
  wallet: { kind: "wallet" },
  collaboration: { kind: "collaboration" },
  settings: { kind: "settings" },
  profile: { kind: "profile" },
  contactNew: { kind: "contactNew" },
  contact: { kind: "contact", id: createId<"Contact">() },
  contactEdit: { kind: "contactEdit", id: createId<"Contact">() },
  contactPay: { kind: "contactPay", id: createId<"Contact">() },
  chat: { kind: "chat", id: saltedId(`unknown:${pubkey}`, salt) },
  bankPaymentOffer: {
    kind: "bankPaymentOffer",
    id: createId<"Contact">(),
    offerId: saltedId("o~1", salt),
  },
  profileEdit: { kind: "profileEdit" },
  sharedListing: {
    kind: "sharedListing",
    id: saltedId(listingKey(pubkey, "listing/one"), salt),
    messageId: createId<"Message">(),
  },
  walletHistory: { kind: "walletHistory" },
  transaction: { kind: "transaction", id: createId<"Transaction">() },
  recurringPaymentNew: { kind: "recurringPaymentNew" },
  recurringPayment: {
    kind: "recurringPayment",
    id: createId<"RecurringPayment">(),
  },
  recurringPaymentEdit: {
    kind: "recurringPaymentEdit",
    id: createId<"RecurringPayment">(),
  },
  topup: { kind: "topup" },
  topupNoAmount: { kind: "topupNoAmount" },
  topupInvoice: { kind: "topupInvoice" },
  onchainSend: { kind: "onchainSend" },
  onchainReceive: { kind: "onchainReceive" },
  onchainTransfer: {
    kind: "onchainTransfer",
    id: createId<"OnchainTransfer">(),
  },
  manualPay: { kind: "manualPay" },
  bankPayment: { kind: "bankPayment" },
  bankPaymentEdit: { kind: "bankPaymentEdit" },
  lnAddressPay: { kind: "lnAddressPay" },
  lnInvoicePay: { kind: "lnInvoicePay" },
  proxyPayments: { kind: "proxyPayments" },
  cash: { kind: "cash" },
  listings: { kind: "listings" },
  listingNew: { kind: "listingNew" },
  listingEdit: { kind: "listingEdit", id: createId<"Listing">() },
  listing: {
    kind: "listing",
    id: saltedId(listingKey(pubkey, "my listing%"), salt),
  },
  bankPaymentNew: { kind: "bankPaymentNew" },
  settingsLanguage: { kind: "settingsLanguage" },
  settingsAppearance: { kind: "settingsAppearance" },
  settingsUnits: { kind: "settingsUnits" },
  settingsTutorial: { kind: "settingsTutorial" },
  settingsSupport: { kind: "settingsSupport" },
  settingsWhatsNew: { kind: "settingsWhatsNew" },
  settingsBlocked: { kind: "settingsBlocked" },
  settingsReceiveMethod: { kind: "settingsReceiveMethod" },
  settingsMasterKeys: { kind: "settingsMasterKeys" },
  settingsNostrIdentity: { kind: "settingsNostrIdentity" },
  advanced: { kind: "advanced" },
  advancedAutoPayLimit: { kind: "advancedAutoPayLimit" },
  advancedInspector: { kind: "advancedInspector" },
  advancedInspectorTimeline: { kind: "advancedInspectorTimeline" },
  advancedPushDebug: { kind: "advancedPushDebug" },
  mints: { kind: "mints" },
  mintNew: { kind: "mintNew" },
  mint: { kind: "mint", id: serviceUrlId("mint", awkward, salt) },
  chatStorage: { kind: "chatStorage" },
  nostrRelays: { kind: "nostrRelays" },
  nostrRelayNew: { kind: "nostrRelayNew" },
  nostrRelay: {
    kind: "nostrRelay",
    id: serviceUrlId("nostrRelay", "wss://relay.example/nostr", salt),
  },
  evoluServers: { kind: "evoluServers" },
  evoluServerNew: { kind: "evoluServerNew" },
  evoluServer: {
    kind: "evoluServer",
    id: serviceUrlId("evoluServer", "wss://evolu.example:4000/x", salt),
  },
  evoluCurrentData: { kind: "evoluCurrentData" },
  evoluHistoryData: { kind: "evoluHistoryData" },
  cashuTokens: { kind: "cashuTokens" },
  cashuProofs: { kind: "cashuProofs" },
  cashuTokenNew: { kind: "cashuTokenNew" },
  cashuTokenEmit: { kind: "cashuTokenEmit" },
  cashuToken: { kind: "cashuToken", id: createId<"CashuOperation">() },
};

/** What expo-router hands a screen: each dynamic segment, decoded twice. */
const routerParams = (path: string, kind: DestinationKind) => {
  const segments = path.split("/").filter(Boolean);
  const params: Record<string, string> = {};
  routes[kind].pattern
    .split("/")
    .filter(Boolean)
    .forEach((part, index) => {
      if (part.startsWith("["))
        params[part.slice(1, -1)] = decodeURIComponent(
          decodeURIComponent(segments[index] ?? ""),
        );
    });
  return params;
};

describe("segment encoding", () => {
  it.each([awkward, "a~b", "~2F", "%", "100%25", "ž/š", " spaced ", ".", ".."])(
    "round-trips %j and reads the same after any number of decodes",
    (value) => {
      const segment = encodeSegment(value);
      expect(segment).not.toMatch(/[/%?#]/);
      expect(decodeURIComponent(segment)).toBe(segment);
      expect(decodeSegment(segment)).toBe(value);
    },
  );

  it.each([".", ".."])(
    "keeps a segment of %j, which the browser would drop",
    (value) => {
      const path = `/${encodeSegment(value)}`;
      expect(new URL(path, "https://app.linky.fit").pathname).toBe(path);
    },
  );

  it("rejects a malformed escape", () => {
    expect(decodeSegment("~E2~82")).toBeNull();
  });
});

describe("routes", () => {
  it.each(destinationKinds)(
    "%s opens on its own path and reads its params back from the router",
    (kind) => {
      const destination = samples[kind];
      const path = pathOf(destination);
      expect(destinationOfPath(path)).toEqual(destination);
      expect(destinationFromParams(kind, routerParams(path, kind))).toEqual(
        destination,
      );
    },
  );

  it("names a service entry by a digest of its URL, so the path holds nothing of the URL", () => {
    const relay = "wss://relay.example/?token=s3cret";
    expect(
      pathOf({
        kind: "nostrRelay",
        id: serviceUrlId("nostrRelay", relay, salt),
      }),
    ).toMatch(/^\/nostr-relay\/[0-9a-f]{16}$/);
    expect(serviceUrlId("mint", " https://MINT.example/cashu/ ", salt)).toBe(
      serviceUrlId("mint", "https://mint.example/cashu", salt),
    );
    expect(
      destinationOfPath("/nostr-relay/wss~3A~2F~2Frelay.example"),
    ).toBeNull();
  });

  const offerPayload = "SPD*1.0*ACC:CZ6508000000192000145399*AM:450.00";
  const contactId = createId<"Contact">();
  const npubText =
    "npub180cvv07tjdrrgpa0j7j7tmnyl2yr6yr7l8j4s3evf6u64th6gkwsyjh6w6";

  it.each([
    {
      kind: "chat",
      id: saltedId(`unknown:${pubkey}`, salt),
    },
    {
      kind: "bankPaymentOffer",
      id: contactId,
      offerId: saltedId(offerPayload, salt),
    },
    {
      kind: "listing",
      id: saltedId(listingKey(pubkey, "garden-chairs"), salt),
    },
    {
      kind: "sharedListing",
      id: saltedId(listingKey(pubkey, "garden-chairs"), salt),
      messageId: createId<"Message">(),
    },
  ] satisfies ReadonlyArray<Destination>)(
    "holds nothing a peer chose or a pubkey in a $kind path",
    (destination) => {
      const path = pathOf(destination);
      for (const raw of [pubkey, npubText, "unknown", "SPD", "garden"])
        expect(path).not.toContain(raw);
      expect(destinationOfPath(path)).toEqual(destination);
    },
  );

  it("builds no path from a raw value that skipped saltedId", () => {
    const chat = { kind: "chat", id: `unknown:${pubkey}` } as const;
    const offer = {
      kind: "bankPaymentOffer",
      id: contactId,
      offerId: offerPayload,
    } as const;
    const listing = { kind: "listing", id: npubText } as const;
    const shared = {
      kind: "sharedListing",
      id: npubText,
      messageId: createId<"Message">(),
    } as const;
    // @ts-expect-error a chat id is not a SaltedId
    expect(() => pathOf(chat)).toThrow();
    // @ts-expect-error an offer id is not a SaltedId
    expect(() => pathOf(offer)).toThrow();
    // @ts-expect-error a listing key is not a SaltedId
    expect(() => pathOf(listing)).toThrow();
    // @ts-expect-error a listing key is not a SaltedId
    expect(() => pathOf(shared)).toThrow();
  });

  it("keys a service entry's id by the device's salt, so a known URL's digest does not name it", () => {
    const relay = "wss://relay.damus.io";
    expect(serviceUrlId("nostrRelay", relay, "a")).toBe(
      serviceUrlId("nostrRelay", relay, "a"),
    );
    expect(serviceUrlId("nostrRelay", relay, "a")).not.toBe(
      serviceUrlId("nostrRelay", relay, "b"),
    );
    expect(serviceUrlId("nostrRelay", relay, "a")).not.toBe(
      createHash("sha256").update(relay).digest("hex").slice(0, 16),
    );
  });

  it("names no destination for params that do not parse", () => {
    expect(destinationFromParams("contact", { id: "not an id" })).toBeNull();
    expect(destinationFromParams("chat", {})).toBeNull();
    expect(destinationOfPath("/contact/not-an-id")).toBeNull();
    expect(destinationOfPath("/nowhere")).toBeNull();
  });

  it("prefers a static segment over a dynamic one", () => {
    expect(destinationOfPath("/contact/new")).toEqual({ kind: "contactNew" });
    expect(destinationOfPath("/wallet/token/new")).toEqual({
      kind: "cashuTokenNew",
    });
  });

  it("leads every screen up to a tab root", () => {
    for (const kind of destinationKinds) {
      let current: Destination | null = samples[kind];
      const seen = new Set<DestinationKind>();
      while (current !== null && !isTab(current.kind)) {
        expect(seen.has(current.kind)).toBe(false);
        seen.add(current.kind);
        current = upOf(current);
      }
      expect(current?.kind ?? kind).toSatisfy(isTab);
    }
  });
});

/** The route paths the files under app/(app) define, groups and index files dropped. */
const appRoutePaths = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".tsx") && !file.includes("_layout"))
    .map((file) =>
      `/${relative(dir, join(dir, file))}`
        .replace(/\.tsx$/, "")
        .replace(/\/\([^)]+\)/g, "")
        .replace(/\/index$/, ""),
    );

it("has one screen file per destination under app/(app)", () => {
  const files = appRoutePaths(join(import.meta.dirname, "../../app/(app)"));
  expect([...files].sort()).toEqual(
    destinationKinds.map((kind) => routes[kind].pattern).sort(),
  );
});
