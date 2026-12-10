import { KeyValueStore, makeInMemoryKeyValueStore } from "@linky-fit/linkshu";
import { DeviceStorageUnavailableError } from "@linky-fit/linksync/evolu";
import { Effect, Layer } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createRecoverySeed } from "../storage/account";
import type { Device, DevicePlatform } from "./device";
import { createDevice } from "./device";
import {
  memoryKv,
  sharedOutboxStore,
  testConfig,
  testStore,
} from "./testing/fakes";

const fakePlatform = (kv = memoryKv()) => {
  let reloads = 0;
  const linkshuKv = makeInMemoryKeyValueStore();
  const platform: DevicePlatform = {
    kv,
    openStore: async () => testStore(),
    servicePorts: () => ({
      kv,
      outboxStore: sharedOutboxStore(),
      keyValueStore: Layer.succeed(KeyValueStore, linkshuKv),
    }),
    saveRecoverySeed: () => {},
    reload: () => {
      reloads += 1;
    },
    resetDevice: () => {},
  };
  return { platform, kv, linkshuKv, reloads: () => reloads };
};

const opened: Device[] = [];
const open = (platform: DevicePlatform) => {
  const device = createDevice(testConfig, platform);
  opened.push(device);
  return device;
};

afterEach(async () => {
  for (const device of opened.splice(0)) {
    const session = device.session();
    if (session._tag === "SignedIn") await session.services.dispose();
  }
  vi.restoreAllMocks();
});

describe("a device", () => {
  it("forgets the replaced seed's wallet counters before reloading into another account", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const fake = fakePlatform();
    const device = open(fake.platform);
    await device.createAccount({ name: "Kavárna", iban: null, picture: null });
    const counter = "linkshu.detCounter.https%3A%2F%2Fmint.example.sat.00ff";
    const seenMint = "linkshu.seenMints.https%3A%2F%2Fmint.example";
    await Effect.runPromise(fake.linkshuKv.set(counter, "42"));
    await Effect.runPromise(fake.linkshuKv.set(seenMint, "42"));
    await device.restoreAccount(await Effect.runPromise(createRecoverySeed));
    expect(await Effect.runPromise(fake.linkshuKv.get(counter))).toBeNull();
    expect(await Effect.runPromise(fake.linkshuKv.get(seenMint))).toBe("42");
    expect(fake.reloads()).toBe(1);
  });

  it("moves to Failed with reason storageUnavailable when persistent storage is unavailable", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const first = fakePlatform();
    const device = open(first.platform);
    await device.createAccount({ name: "Kavárna", iban: null, picture: null });

    const second = fakePlatform(first.kv);
    const restarted = open({
      ...second.platform,
      openStore: async () => {
        throw new DeviceStorageUnavailableError();
      },
    });
    await vi.waitFor(() =>
      expect(restarted.session()).toEqual({
        _tag: "Failed",
        reason: "storageUnavailable",
      }),
    );
  });
});
