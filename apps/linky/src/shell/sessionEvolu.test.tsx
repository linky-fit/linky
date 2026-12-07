import { createEvoluDeps, createRun } from "@evolu/web";
import { Effect } from "effect";
import { AtomRegistry } from "effect/reactivity";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  makeTestAppRegistry,
  signedInSession,
} from "../../test/webAppRegistry";
import { makePlatformPorts } from "../platform/ports";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import {
  AppMnemonicUnreadable,
  evoluAtom,
  openSessionEvolu,
} from "@linky-fit/linky-core/state/session/evolu";
import { linkyStoreAtom } from "@linky-fit/linky-core/state/session/store";

const openLinkyEvolu = vi.hoisted(() => vi.fn(() => Promise.resolve({})));
const openLinkyStore = vi.hoisted(() => vi.fn());
vi.mock("@linky-fit/linksync/evolu", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@linky-fit/linksync/evolu")>()),
  openLinkyEvolu,
  openLinkyStore,
}));

const run = createRun(createEvoluDeps());

const recommended = [
  "wss://evolu.eu.freedomrelay.dev",
  "wss://evolu.linky.fit",
];
const free = "wss://free.evoluhq.com";
const userKey = "linky.evoluServers.user.v1";

/** Boots the way main.tsx does for a signed-in session and returns the registry. */
const boot = async (
  appMnemonic: string | null = null,
  evoluRelayDefaults: string[] = [],
) => {
  const ports = makePlatformPorts();
  const registry = makeTestAppRegistry({
    ports: { ...ports, config: { ...ports.config, evoluRelayDefaults } },
    session: signedInSession({ appMnemonic }),
  });
  await openSessionEvolu(registry, run, { memoryOnly: false });
  return registry;
};

const expectTransports = (relayUrls: string[]) =>
  expect(openLinkyEvolu).toHaveBeenCalledWith(
    run,
    expect.objectContaining({ relayUrls }),
  );

beforeEach(() => {
  vi.stubGlobal("__APP_VERSION__", "test");
  localStorage.clear();
  openLinkyEvolu.mockClear();
  openLinkyStore.mockReset();
});

describe("Evolu relay upgrade to recommended relays", () => {
  it("keeps the untouched old defaults that are not recommended as the user's", async () => {
    await boot("seed");
    expect(localStorage.getItem(userKey)).toBe(JSON.stringify([free]));
    expectTransports([...recommended, free]);
  });
});

describe("session database", () => {
  it("propagates memoryOnly and derives hasEvoluRelay from valid WebSocket transports", async () => {
    const { store } = makeTestLinkyStore();
    openLinkyStore.mockResolvedValue(store);
    const ports = makePlatformPorts();
    const registry = makeTestAppRegistry({
      ports: {
        ...ports,
        config: { ...ports.config, evoluRelayDefaults: ["not-a-ws-url"] },
      },
      session: signedInSession(),
    });
    const opened = await openSessionEvolu(registry, run, { memoryOnly: true });
    expect(opened.hasEvoluRelay).toBe(false);
    expect(opened.memoryOnly).toBe(true);
    await Effect.runPromise(AtomRegistry.getResult(registry, linkyStoreAtom));
    expect(openLinkyStore).toHaveBeenCalledWith(
      opened.evolu,
      expect.objectContaining({
        hasEvoluRelay: false,
        memoryOnly: true,
      }),
    );
  });

  it("opens nothing when secure storage could not read the app mnemonic", async () => {
    const registry = makeTestAppRegistry({
      session: {
        _tag: "SignedIn",
        secrets: signedInSession().secrets,
        degraded: true,
        cause: "timed out",
        unreadable: new Set(["appMnemonic"]),
      },
    });
    await expect(
      openSessionEvolu(registry, run, { memoryOnly: false }),
    ).rejects.toBeInstanceOf(AppMnemonicUnreadable);
    expect(openLinkyEvolu).not.toHaveBeenCalled();
    expect(registry.get(evoluAtom)).toBeNull();
  });
});
