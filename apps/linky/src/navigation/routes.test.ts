import { createHash } from "node:crypto";
import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { createId } from "@linky-fit/linksync";
import { parsePubkey } from "@linky-fit/linkstr";
import { describe, expect, it } from "vitest";
import {
  destinationKinds,
  isTab,
  paramId,
  pathOf,
  routeFromParams,
  routeOfPath,
  routePath,
  routes,
  upOf,
  type Destination,
  type DestinationKind,
  type Route,
} from "./routes";
import { isSaltedId } from "./saltedId";

const pubkey = parsePubkey(
  "3bf0c63fcb93463407af97a5e5ee64fa883d107ef9e558472c4eb9aaaefa459d",
);
if (pubkey === null) throw new Error("bad test pubkey");

const salt = "device-salt";

const awkward = "https://mint.example/a b/%2F~x?y=1&z=ž#frag";
const offerPayload = "SPD*1.0*ACC:CZ6508000000192000145399*AM:450.00";

/** One destination of every kind, with values a server could read meaning into. */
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
  chat: { kind: "chat", id: `unknown:${pubkey}` },
  bankPaymentOffer: {
    kind: "bankPaymentOffer",
    id: createId<"Contact">(),
    offerId: offerPayload,
  },
  profileEdit: { kind: "profileEdit" },
  sharedListing: {
    kind: "sharedListing",
    id: { author: pubkey, listingId: "garden chairs/../one" },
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
    id: { author: pubkey, listingId: "my listing%" },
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
  mint: { kind: "mint", id: awkward },
  chatStorage: { kind: "chatStorage" },
  nostrRelays: { kind: "nostrRelays" },
  nostrRelayNew: { kind: "nostrRelayNew" },
  nostrRelay: {
    kind: "nostrRelay",
    id: "wss://relay.example/nostr?token=s3cret",
  },
  evoluServers: { kind: "evoluServers" },
  evoluServerNew: { kind: "evoluServerNew" },
  evoluServer: {
    kind: "evoluServer",
    id: " wss://evolu.example:4000/x ",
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

const paramsOf = (
  destination: Destination,
): Readonly<Record<string, unknown>> => destination;

/** The text of a param's value, and of each field of a listing. */
const textsOf = (value: unknown): ReadonlyArray<string> =>
  typeof value === "string"
    ? [value, value.trim()]
    : typeof value === "object" && value !== null
      ? Object.values(value).flatMap(textsOf)
      : [];

const windows = (text: string, size: number) =>
  Array.from({ length: Math.max(0, text.length - size + 1) }, (_, index) =>
    text.slice(index, index + size),
  );

describe("routes", () => {
  it.each(destinationKinds)(
    "%s opens on its own path and reads its route back from the router",
    (kind) => {
      const destination = samples[kind];
      const path = pathOf(destination, salt);
      const route = routeOfPath(path);
      expect(route?.kind).toBe(kind);
      expect(route && routePath(route)).toBe(path);
      expect(routeFromParams(kind, routerParams(path, kind))).toEqual(route);
    },
  );

  it.each(destinationKinds)(
    "%s keeps every param out of its path, holding each as a SaltedId",
    (kind) => {
      const destination = samples[kind];
      const path = pathOf(destination, salt);
      const pattern = routes[kind].pattern.split("/");
      const segments = path.split("/");
      expect(segments).toHaveLength(pattern.length);
      pattern.forEach((part, index) => {
        const segment = segments[index] ?? "";
        if (!part.startsWith("[")) return expect(segment).toBe(part);
        const value = paramsOf(destination)[part.slice(1, -1)];
        expect(segment).toSatisfy(isSaltedId);
        for (const text of textsOf(value))
          for (const piece of windows(text, 8))
            expect(segment).not.toContain(piece);
      });
    },
  );

  it("holds the SaltedId a screen indexes its items by", () => {
    const listing = { author: pubkey, listingId: "garden chairs" };
    const messageId = createId<"Message">();
    expect(
      routeOfPath(
        pathOf({ kind: "sharedListing", id: listing, messageId }, salt),
      ),
    ).toEqual({
      kind: "sharedListing",
      id: paramId("listing", "id", listing, salt),
      messageId: paramId("sharedListing", "messageId", messageId, salt),
    });
    expect(routeOfPath(pathOf({ kind: "mint", id: awkward }, salt))).toEqual({
      kind: "mint",
      id: paramId("mint", "id", awkward, salt),
    });
  });

  it("keys a param's id by the device's salt, so a known value's digest does not name it", () => {
    const relay = "wss://relay.damus.io";
    const idUnder = (deviceSalt: string) =>
      paramId("nostrRelay", "id", relay, deviceSalt);
    expect(idUnder("a")).toBe(idUnder("a"));
    expect(idUnder("a")).not.toBe(idUnder("b"));
    expect(idUnder("a")).not.toBe(
      createHash("sha256").update(relay).digest("hex").slice(0, 16),
    );
  });

  it("names a mint by its normalized URL", () => {
    expect(paramId("mint", "id", " https://MINT.example/cashu/ ", salt)).toBe(
      paramId("mint", "id", "https://mint.example/cashu", salt),
    );
  });

  it("opens no route for a segment that is not a SaltedId", () => {
    expect(routeOfPath(`/contact/${createId<"Contact">()}`)).toBeNull();
    expect(routeOfPath("/nostr-relay/wss~3A~2F~2Frelay.example")).toBeNull();
    expect(routeFromParams("contact", { id: "not an id" })).toBeNull();
    expect(routeFromParams("chat", {})).toBeNull();
    expect(routeOfPath("/nowhere")).toBeNull();
  });

  it("prefers a static segment over a dynamic one", () => {
    expect(routeOfPath("/contact/new")).toEqual({ kind: "contactNew" });
    expect(routeOfPath("/wallet/token/new")).toEqual({
      kind: "cashuTokenNew",
    });
  });

  it("goes up to the screen of the same item without resolving it", () => {
    const id = createId<"Contact">();
    const edit = routeOfPath(pathOf({ kind: "contactEdit", id }, salt));
    expect(edit && upOf(edit)).toEqual(
      routeOfPath(pathOf({ kind: "contact", id }, salt)),
    );
  });

  it("leads every screen up to a tab root", () => {
    for (const kind of destinationKinds) {
      let current: Route | null = routeOfPath(pathOf(samples[kind], salt));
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
