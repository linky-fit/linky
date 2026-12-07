import { derivePubkey, NostrSecretKey } from "@linky-fit/linkstr";
import { createIdFromString } from "@linky-fit/linksync";
import { describe, expect, it } from "vitest";
import { memoryKv } from "../testing/appRegistry";
import { fakeBeaconPort } from "../testing/beaconPort";
import { makeBeaconStore } from "./beaconStore";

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
});
