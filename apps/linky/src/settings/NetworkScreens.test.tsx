import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import {
  newRelayUrlAtom,
  nostrRelayUrlsAtom,
  recommendedRelaysAtom,
  relayCommandsAtom,
} from "@linky-fit/linky-core/state/messages/relays";
import { evoluServersAtom } from "@linky-fit/linky-core/state/session/evoluSettings";
import { router } from "expo-router";
import { afterEach, describe, expect, it, vi, type Mock } from "vitest";
import { byTestId, press, typeInto } from "../../test/dom";
import { render } from "../../test/render";
import { testRoute } from "../../test/route";
import { deviceSaltAtom } from "../navigation/deviceSalt";
import { paramId, routePath } from "../navigation/routes";

const RECOMMENDED = "wss://recommended.example";
const CUSTOM = "wss://custom.example";
const EVOLU = "wss://evolu.example";

interface RelayDomainParams {
  readonly selectedRelayUrl: string | null;
  readonly openRelays: () => void;
}

const fake: {
  relayDomain: RelayDomainParams | null;
  evolu: {
    offline: Set<string>;
    saved: Array<ReadonlyArray<string>>;
    errorType: string | null;
    clearArmed: boolean;
    requestClearDatabase: Mock<() => void>;
    setOffline: Mock<(url: string, offline: boolean) => void>;
  };
} = vi.hoisted(() => ({
  relayDomain: null,
  evolu: {
    offline: new Set(),
    saved: [],
    errorType: null,
    clearArmed: false,
    requestClearDatabase: vi.fn(),
    setOffline: vi.fn(),
  },
}));

vi.mock("@linky-fit/linky-core/react/settings/useRelayDomain", () => ({
  useRelayDomain: (params: {
    selectedRelayUrl: string | null;
    openRelays: () => void;
  }) => {
    fake.relayDomain = params;
  },
}));
vi.mock("@linky-fit/linky-core/react/settings/useRelayHealth", async () => ({
  ...(await vi.importActual<
    typeof import("@linky-fit/linky-core/react/settings/useRelayHealth")
  >("@linky-fit/linky-core/react/settings/useRelayHealth")),
  useRelayHealth: () =>
    new Map([[CUSTOM, { state: "unreachable", detail: "refused" }]]),
}));
vi.mock("@linky-fit/linky-core/react/settings/useEvoluSettings", () => {
  const settings = () => ({
    clearDatabaseArmed: fake.evolu.clearArmed,
    evoluErrorType: fake.evolu.errorType,
    evoluHasError: fake.evolu.errorType !== null,
    evoluHistoryCount: 12,
    evoluServerStatusByUrl: { [EVOLU]: "connected" },
    evoluServerUrls: [EVOLU],
    evoluShards: [],
    evoluSyncOwnerIds: ["owner"],
    evoluTableCounts: { contact: 2, message: 3 },
    evoluWipeStorageIsBusy: false,
    isEvoluServerOffline: (url: string) => fake.evolu.offline.has(url),
    isEvoluServerRecommended: () => false,
    newEvoluServerUrl: "",
    requestClearDatabase: fake.evolu.requestClearDatabase,
    saveEvoluServerUrls: (urls: ReadonlyArray<string>) =>
      fake.evolu.saved.push(urls),
    setEvoluServerOffline: fake.evolu.setOffline,
    setNewEvoluServerUrl: () => {},
    setStatus: () => {},
    syncOwnerId: "owner",
  });
  return {
    useEvoluSettings: settings,
    useEvoluErrorType: () => fake.evolu.errorType,
    useEvoluReloadRequired: () => false,
  };
});
vi.mock("@linky-fit/linky-core/react/settings/evolu", () => ({
  useOpenedEvolu: () => ({ evolu: {}, run: { deps: {} } }),
  retryQuotaSync: () => [],
}));

import { EvoluServerScreen, EvoluServersScreen } from "./EvoluScreens";
import {
  NostrRelayNewScreen,
  NostrRelayScreen,
  NostrRelaysScreen,
} from "./NostrRelayScreens";
import { RelaySync } from "./RelaySync";

afterEach(() => {
  fake.relayDomain = null;
  fake.evolu.offline.clear();
  fake.evolu.saved.length = 0;
  fake.evolu.errorType = null;
  fake.evolu.requestClearDatabase.mockClear();
  fake.evolu.setOffline.mockClear();
  vi.mocked(router.push).mockClear();
  vi.mocked(router.back).mockClear();
  vi.mocked(router.replace).mockClear();
  testRoute.params = {};
  testRoute.pathname = "/contacts";
});

const relayRegistry = () => {
  const registry = makeTestAppRegistry();
  registry.set(recommendedRelaysAtom, {
    nostr: [RECOMMENDED],
    evolu: [],
    retiredNostr: [],
  });
  registry.set(nostrRelayUrlsAtom, [RECOMMENDED, CUSTOM]);
  return registry;
};

const openRelay = (registry: ReturnType<typeof relayRegistry>, url: string) => {
  const id = paramId("nostrRelay", "id", url, registry.get(deviceSaltAtom));
  testRoute.params = { id };
  testRoute.pathname = routePath({ kind: "nostrRelay", id });
};

describe("Nostr relay screens", () => {
  it("lists the relays with the recommended ones marked and an unreachable one's reason, opening each by a salted path", async () => {
    const registry = relayRegistry();
    const container = await render(<NostrRelaysScreen />, registry);
    const rows = container.querySelectorAll('[data-testid="open-nostrRelay"]');
    expect([...rows].map((row) => row.textContent)).toEqual([
      expect.stringContaining("Recommended"),
      expect.stringContaining("refused"),
    ]);
    await press(rows[1] instanceof HTMLElement ? rows[1] : null);
    expect(router.push).toHaveBeenCalledWith(
      routePath({
        kind: "nostrRelay",
        id: paramId("nostrRelay", "id", CUSTOM, registry.get(deviceSaltAtom)),
      }),
    );
    expect(vi.mocked(router.push).mock.calls[0]?.[0]).not.toContain(
      "custom.example",
    );
  });

  it("deletes the user's relay through the relay sync and keeps a recommended one", async () => {
    const requestDeleteSelectedRelay = vi.fn();
    const registry = relayRegistry();
    registry.set(relayCommandsAtom, {
      read: () => ({ requestDeleteSelectedRelay, saveNewRelay: vi.fn() }),
    });
    openRelay(registry, CUSTOM);
    const custom = await render(<NostrRelayScreen />, registry);
    await press(byTestId(custom, "nostr-relay-delete"));
    expect(requestDeleteSelectedRelay).toHaveBeenCalled();

    openRelay(registry, RECOMMENDED);
    const recommended = await render(<NostrRelayScreen />, registry);
    expect(byTestId(recommended, "nostr-relay-delete")).toBeNull();
  });

  it("saves a relay only once its URL is a relay's", async () => {
    const saveNewRelay = vi.fn();
    const registry = relayRegistry();
    registry.set(relayCommandsAtom, {
      read: () => ({ requestDeleteSelectedRelay: vi.fn(), saveNewRelay }),
    });
    const container = await render(<NostrRelayNewScreen />, registry);
    const save = () =>
      byTestId(container, "nostr-relay-save")?.closest("button") ?? null;
    await typeInto(byTestId(container, "nostr-relay-url"), "https://x");
    expect(save()?.disabled).toBe(true);
    await typeInto(byTestId(container, "nostr-relay-url"), CUSTOM);
    expect(registry.get(newRelayUrlAtom)).toBe(CUSTOM);
    await press(save());
    expect(saveNewRelay).toHaveBeenCalled();
  });

  it("tells the relay sync which relay the screen shows and opens the list after an edit", async () => {
    const registry = relayRegistry();
    openRelay(registry, CUSTOM);
    await render(<RelaySync networkEnabled={false} />, registry);
    expect(fake.relayDomain?.selectedRelayUrl).toBe(CUSTOM);
    fake.relayDomain?.openRelays();
    expect(router.replace).toHaveBeenCalledWith("/nostr-relays");
  });
});

describe("Evolu server screens", () => {
  it("lists the relays with their sync state and arms the database clear", async () => {
    const container = await render(<EvoluServersScreen />);
    expect(byTestId(container, "evolu-server-list")?.textContent).toContain(
      EVOLU,
    );
    expect(byTestId(container, "evoluData")?.textContent).toContain("5");
    await press(byTestId(container, "evolu-clear-database"));
    expect(fake.evolu.requestClearDatabase).toHaveBeenCalled();
  });

  it("refuses to clear the database while a relay's quota blocks sync", async () => {
    fake.evolu.errorType = "ProtocolQuotaError";
    const container = await render(<EvoluServersScreen />);
    const clear = byTestId(container, "evolu-clear-database");
    expect(
      clear instanceof HTMLButtonElement
        ? clear.disabled
        : clear?.getAttribute("aria-disabled"),
    ).toBeTruthy();
  });

  it("takes a relay offline and removes it after a second press", async () => {
    const registry = makeTestAppRegistry();
    registry.set(evoluServersAtom, {
      configuredUrls: [EVOLU],
      disabledUrls: [],
      statusByUrl: {},
      reloadRequired: false,
    });
    const id = paramId(
      "evoluServer",
      "id",
      EVOLU,
      registry.get(deviceSaltAtom),
    );
    testRoute.params = { id };
    const container = await render(<EvoluServerScreen />, registry);
    await press(
      byTestId(container, "evoluServerOfflineLabel")?.querySelector(
        '[role="switch"]',
      ) ?? null,
    );
    expect(fake.evolu.setOffline).toHaveBeenCalledWith(EVOLU, true);
    await press(byTestId(container, "evolu-server-remove"));
    expect(fake.evolu.saved).toEqual([]);
    await press(byTestId(container, "evolu-server-remove"));
    expect(fake.evolu.saved).toEqual([[]]);
  });
});
