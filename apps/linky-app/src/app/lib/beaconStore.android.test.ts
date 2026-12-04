// @vitest-environment jsdom
import { derivePubkey, NostrSecretKey } from "@linky-fit/linkstr";
import { createIdFromString } from "@linky-fit/linksync";
import { describe, expect, it, vi } from "vitest";

const bridgeCalls = vi.hoisted(() => {
  const calls: string[][] = [];
  const record =
    (name: string) =>
    (...args: string[]) => {
      calls.push([name, ...args]);
    };
  Reflect.set(globalThis, "LinkyNativeBeacon", {
    getPermissionState: () => "granted",
    requestPermissions: record("requestPermissions"),
    setIdentity: record("setIdentity"),
    setKeys: record("setKeys"),
    setTrade: record("setTrade"),
    start: record("start"),
    stop: record("stop"),
    takeStoppedByUser: () => false,
  });
  return calls;
});

vi.mock("../../platform/runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../platform/runtime")>()),
  getPlatformTarget: () => "android",
}));

const { beaconStore } = await import("./beaconStore");

const pubkeyOf = (fill: number) =>
  derivePubkey(NostrSecretKey.make(new Uint8Array(32).fill(fill)));
const [alice, bob, carol] = [1, 2, 3].map(pubkeyOf);
const aliceId = createIdFromString<"Contact">("alice");
const peers = {
  contactIdByPubkey: new Map([[alice, aliceId]]),
  hidden: new Set([]),
};

describe("beacon store on Android", () => {
  it("hands the key table to window.LinkyNativeBeacon as JSON", () => {
    const key = {
      pubkey: alice,
      beaconKeyHex: "11".repeat(32),
      priority: 0,
      name: "Alice",
    };
    beaconStore.setBeaconPeers({ supported: true, peers, ownPubkey: carol });
    beaconStore.setBeaconEnabled(true);
    beaconStore.setBeaconKeyTable([key]);

    expect(bridgeCalls).toEqual([
      ["setIdentity", carol],
      ["setKeys", JSON.stringify([key])],
      ["setTrade", "none"],
      ["start"],
    ]);
  });

  it("decodes the shell's window events, JSON or object", () => {
    window.dispatchEvent(
      new CustomEvent("linky-beacon-nearby", {
        detail: JSON.stringify({
          contacts: [{ pubkey: alice, state: "buy", lastSeenMs: 1 }],
        }),
      }),
    );
    window.dispatchEvent(
      new CustomEvent("linky-beacon-identities", {
        detail: { pubkeys: [bob.toUpperCase(), "not-a-pubkey"] },
      }),
    );

    expect(beaconStore.getBeaconSnapshot().nearbyContacts).toEqual([
      { pubkey: alice, contactId: aliceId, state: "buy" },
    ]);
    expect(beaconStore.getBeaconSnapshot().nearbyIdentities).toEqual([bob]);
  });

  it("ignores a malformed event", () => {
    const before = beaconStore.getBeaconSnapshot();
    window.dispatchEvent(
      new CustomEvent("linky-beacon-permission", { detail: "{" }),
    );
    expect(beaconStore.getBeaconSnapshot()).toBe(before);
  });

  it("retries a start when the page becomes visible again", () => {
    window.dispatchEvent(
      new CustomEvent("linky-beacon-status", {
        detail: {
          running: false,
          bluetoothOn: true,
          advertising: false,
          error: "start_not_allowed",
        },
      }),
    );
    bridgeCalls.length = 0;
    document.dispatchEvent(new Event("visibilitychange"));
    expect(bridgeCalls.at(-1)).toEqual(["start"]);
  });
});
