import { derivePubkey, NostrSecretKey } from "@linky-fit/linkstr";
import { createIdFromString } from "@linky-fit/linksync";
import { beforeEach, describe, expect, it } from "vitest";
import { memoryKv } from "../testing/appRegistry";
import { fakeBeaconPort } from "../testing/beaconPort";
import {
  makeBeaconStore,
  nearbyContactsFrom,
  nearbyIdentitiesFrom,
} from "./beaconStore";

const pubkeyOf = (fill: number) =>
  derivePubkey(NostrSecretKey.make(new Uint8Array(32).fill(fill)));
const [alice, bob, carol, mallory] = [1, 2, 3, 4].map(pubkeyOf);
const aliceId = createIdFromString<"Contact">("alice");
const bobId = createIdFromString<"Contact">("bob");
const malloryId = createIdFromString<"Contact">("mallory");

const peers = {
  contactIdByPubkey: new Map([
    [alice, aliceId],
    [bob, bobId],
    [mallory, malloryId],
  ]),
  hidden: new Set([mallory]),
};

describe("nearbyContactsFrom", () => {
  it("lists contacts with a trade first, then the most recently seen", () => {
    expect(
      nearbyContactsFrom(
        [
          { pubkey: alice, state: "nearby", lastSeenMs: 300 },
          { pubkey: bob, state: "nearby", lastSeenMs: 100 },
          { pubkey: bob, state: "sell", lastSeenMs: 200 },
          { pubkey: carol, state: "buy", lastSeenMs: 400 },
          { pubkey: mallory, state: "buy", lastSeenMs: 400 },
        ],
        peers,
      ),
    ).toEqual([
      { pubkey: bob, contactId: bobId, state: "sell" },
      { pubkey: alice, contactId: aliceId, state: "nearby" },
    ]);
  });
});

describe("nearbyIdentitiesFrom", () => {
  it("keeps only pubkeys that are neither contacts nor hidden", () => {
    expect(nearbyIdentitiesFrom([alice, carol, mallory], peers)).toEqual([
      carol,
    ]);
  });
});

describe("beacon store and native service", () => {
  const key = {
    pubkey: alice,
    beaconKeyHex: "11".repeat(32),
    priority: 0,
    name: "Alice",
  };
  let native = fakeBeaconPort();
  let kv = memoryKv();
  let store = makeBeaconStore(native.port, kv.kv);

  beforeEach(() => {
    native = fakeBeaconPort();
    kv = memoryKv();
    store = makeBeaconStore(native.port, kv.kv);
    store.setBeaconPeers({ supported: true, peers, ownPubkey: carol });
  });

  it("starts only once the key table exists, pushing keys and trade first", () => {
    store.setBeaconEnabled(true);
    expect(native.calls).toEqual([]);

    store.setBeaconKeyTable([key]);
    expect(native.calls).toEqual([
      ["setIdentity", carol],
      ["setKeys", [key]],
      ["setTrade", "none"],
      ["start"],
    ]);
    expect(store.getBeaconSnapshot().keyCount).toBe(1);

    store.setBeaconKeyTable([key]);
    store.setBeaconTrade("buy");
    expect(native.calls.slice(4)).toEqual([["setTrade", "buy"]]);
  });

  it("stops when the switch goes off or support is lost", () => {
    store.setBeaconKeyTable([key]);
    store.setBeaconEnabled(true);
    store.setBeaconEnabled(false);
    expect(native.calls.at(-1)).toEqual(["stop"]);

    store.setBeaconEnabled(true);
    store.setBeaconPeers({ supported: false, peers, ownPubkey: carol });
    expect(native.calls.at(-1)).toEqual(["stop"]);
  });

  it("starts nothing until the permission is granted", () => {
    native.native.permission = "prompt";
    store = makeBeaconStore(native.port, kv.kv);
    store.setBeaconPeers({ supported: true, peers, ownPubkey: carol });
    store.setBeaconKeyTable([key]);
    store.setBeaconEnabled(true);
    expect(native.calls).toEqual([]);

    native.emit.permission("granted");
    expect(native.calls.at(-1)).toEqual(["start"]);
  });

  const status = (running: boolean, error: string | null) => ({
    running,
    bluetoothOn: true,
    advertising: running,
    error,
  });

  it("keeps the switch on when native could not start", () => {
    store.setBeaconKeyTable([key]);
    store.setBeaconEnabled(true);
    native.emit.status(status(false, "permission"));

    expect(store.getBeaconSnapshot().enabled).toBe(true);
    expect(store.getBeaconSnapshot().status.error).toBe("permission");

    native.calls.length = 0;
    store.setBeaconTrade("sell");
    expect(native.calls.at(-1)).toEqual(["start"]);
  });

  it("turns the switch off when the notification stopped the service", () => {
    store.setBeaconKeyTable([key]);
    store.setBeaconEnabled(true);
    native.emit.status(status(true, null));
    native.native.stoppedByUser = true;
    native.emit.status(status(false, null));

    expect(store.getBeaconSnapshot().enabled).toBe(false);
    expect(kv.items.get("linky.beacon.enabled.v1")).toBeUndefined();
    expect(native.native.stoppedByUser).toBe(false);
  });

  it("retries a refused start when the app returns to the foreground", () => {
    store.setBeaconKeyTable([key]);
    store.setBeaconEnabled(true);
    native.emit.status(status(false, "start_not_allowed"));
    native.calls.length = 0;

    native.emit.foreground();
    expect(native.calls.at(-1)).toEqual(["start"]);
    expect(store.getBeaconSnapshot().enabled).toBe(true);
  });

  it("mirrors native nearby and identity snapshots", () => {
    native.emit.nearby([{ pubkey: alice, state: "buy", lastSeenMs: 1 }]);
    native.emit.identities([bob, carol]);

    expect(store.getBeaconSnapshot().nearbyContacts).toEqual([
      { pubkey: alice, contactId: aliceId, state: "buy" },
      { pubkey: bob, contactId: bobId, state: "nearby" },
    ]);
    expect(store.getBeaconSnapshot().nearbyIdentities).toEqual([carol]);
  });

  it("resolves a permission request with native's answer", async () => {
    native.native.permission = "prompt";
    const request = store.requestBeaconPermissions();
    native.emit.permission("denied");

    expect(await request).toBe("denied");
    expect(store.getBeaconSnapshot().permission).toBe("denied");
  });

  it("answers at once when there is nothing to ask", async () => {
    native.native.canRequest = false;
    expect(await store.requestBeaconPermissions()).toBe("granted");
  });

  it("holds a tapped trade notification until the shell opens it", () => {
    native.emit.openConversation(alice);
    expect(store.getBeaconSnapshot().pendingOpen?.pubkey).toBe(alice);
    expect(store.takeBeaconPendingOpen()).toBe(alice);
    expect(store.takeBeaconPendingOpen()).toBeNull();
  });
});

describe("beacon store at launch", () => {
  it("starts with the switch off after the notification stopped the service unheard", () => {
    const kv = memoryKv({ "linky.beacon.enabled.v1": "true" });
    const native = fakeBeaconPort({
      permission: "granted",
      stoppedByUser: true,
      canRequest: true,
    });

    expect(
      makeBeaconStore(native.port, kv.kv).getBeaconSnapshot().enabled,
    ).toBe(false);
    expect(kv.items.get("linky.beacon.enabled.v1")).toBeUndefined();
  });

  it("keeps the switch on when no Stop is pending", () => {
    const kv = memoryKv({ "linky.beacon.enabled.v1": "true" });
    expect(
      makeBeaconStore(fakeBeaconPort().port, kv.kv).getBeaconSnapshot().enabled,
    ).toBe(true);
  });
});

describe("beacon store before an identity change", () => {
  it("stops native even when this page never started it, and starts nothing again", () => {
    const native = fakeBeaconPort();
    const store = makeBeaconStore(native.port, memoryKv().kv);

    store.stopBeaconForIdentityChange();
    store.setBeaconPeers({ supported: true, peers, ownPubkey: carol });
    store.setBeaconKeyTable([
      { pubkey: alice, beaconKeyHex: "11".repeat(32), priority: 0, name: "" },
    ]);
    store.setBeaconEnabled(true);
    native.emit.foreground();

    expect(native.calls).toEqual([["stop"]]);
  });

  it("stays off once the identity change did not happen, and starts when the user switches it on again", () => {
    const native = fakeBeaconPort();
    const store = makeBeaconStore(native.port, memoryKv().kv);
    store.setBeaconPeers({ supported: true, peers, ownPubkey: carol });
    store.setBeaconKeyTable([
      { pubkey: alice, beaconKeyHex: "11".repeat(32), priority: 0, name: "" },
    ]);
    store.setBeaconEnabled(true);
    store.stopBeaconForIdentityChange();
    native.calls.length = 0;

    store.abandonIdentityChange();
    native.emit.status({
      running: false,
      bluetoothOn: true,
      advertising: false,
      error: null,
    });
    expect(store.getBeaconSnapshot().enabled).toBe(false);
    expect(native.calls).not.toContainEqual(["start"]);

    store.setBeaconEnabled(true);
    expect(native.calls.at(-1)).toEqual(["start"]);
  });
});
