import { Context, Effect } from "effect";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { encodeNsec, RelayUrl } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
const state = vi.hoisted(() => ({
  fetchWrapEvent: vi.fn<() => Effect.Effect<unknown>>(() =>
    Effect.succeed(null),
  ),
  runConfig: vi.fn(),
  nsec: "",
}));
vi.mock("@linky-fit/linkstr", async (orig) => {
  const original = await orig<typeof import("@linky-fit/linkstr")>();
  const inbox = Context.Service<{
    fetchWrapEvent: typeof state.fetchWrapEvent;
  }>("test/inbox");
  return {
    ...original,
    WrapInbox: inbox,
    runLinkstr: (
      config: unknown,
      eff: Effect.Effect<
        unknown,
        unknown,
        { fetchWrapEvent: typeof state.fetchWrapEvent }
      >,
    ) => {
      state.runConfig(config);
      return Effect.runPromise(Effect.provideService(eff, inbox, state));
    },
  };
});
vi.mock("./browserStorage.web", async (orig) => ({
  ...(await orig<typeof import("./browserStorage.web")>()),
  getStoredPushNsec: async () => state.nsec,
}));
vi.mock("workbox-precaching", () => ({
  precacheAndRoute: vi.fn(),
  createHandlerBoundToURL: vi.fn(),
}));
vi.mock("workbox-routing", () => ({
  registerRoute: vi.fn(),
  NavigationRoute: class {},
}));
vi.mock("workbox-expiration", () => ({ ExpirationPlugin: class {} }));
vi.mock("workbox-strategies", () => ({ CacheFirst: class {} }));
const recipient = makeIdentity();
const data = {
  outerEventId: "a".repeat(64),
  recipientPubkey: recipient.pubkey,
  relayHints: ["wss://attacker.example"],
};
const handlers = new Map<string, (e: unknown) => void>();
const showNotification = vi.fn(async () => {});
const hidden = {
  url: "https://app.linky.fit",
  postMessage: vi.fn(),
  focused: false,
  visibilityState: "hidden",
};
const matchAll = vi.fn(async (): Promise<object[]> => []);
const push = async (body = "New") => {
  const pending: Promise<void>[] = [];
  handlers.get("push")?.({
    data: { json: () => ({ body, data }) },
    waitUntil: (p: Promise<void>) => pending.push(p),
  });
  await Promise.all(pending);
};
beforeEach(async () => {
  vi.clearAllMocks();
  matchAll.mockResolvedValue([]);
  state.nsec = encodeNsec(recipient.secretKey);
  vi.stubGlobal("self", {
    addEventListener: (t: string, cb: (e: unknown) => void) =>
      handlers.set(t, cb),
    clients: { matchAll },
    registration: { showNotification },
    navigator: { language: "en" },
    location: { origin: "https://app.linky.fit" },
  });
  (await import("./sw.web")).configureServiceWorker({
    precacheManifest: [{ url: "index.html", revision: "1" }],
    readRelays: () => [RelayUrl.make("wss://configured.example")],
    allowInsecureLocalhostRelays: false,
    onchainOperator: null,
    openInRunningAppByMessage: true,
    onlyOwnIdentity: true,
    reportPushOutcomes: true,
  });
});
describe("service worker push", () => {
  it("uses only configured relays, strips relayHints, and drops foreign/empty/switched identities", async () => {
    await push();
    expect(state.runConfig).toHaveBeenCalledWith({
      secretKey: recipient.secretKey,
      readRelays: ["wss://configured.example"],
      allowInsecureLocalhost: false,
    });
    expect(state.fetchWrapEvent).toHaveBeenCalledWith(data.outerEventId, {
      timeout: 5000,
    });
    expect(showNotification).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        data: {
          outerEventId: data.outerEventId,
          recipientPubkey: data.recipientPubkey,
        },
      }),
    );
    for (const nsec of [encodeNsec(makeIdentity().secretKey), ""]) {
      vi.clearAllMocks();
      state.nsec = nsec;
      matchAll.mockResolvedValue([hidden]);
      await push();
      expect(state.fetchWrapEvent).not.toHaveBeenCalled();
      expect(showNotification).not.toHaveBeenCalled();
    }
    vi.clearAllMocks();
    const setAppBadge = vi.fn(async () => {});
    vi.stubGlobal("navigator", { setAppBadge });
    state.nsec = encodeNsec(recipient.secretKey);
    matchAll.mockResolvedValue([hidden]);
    state.fetchWrapEvent.mockImplementationOnce(() => {
      state.nsec = encodeNsec(makeIdentity().secretKey);
      return Effect.succeed(null);
    });
    await push();
    expect(state.fetchWrapEvent).toHaveBeenCalledOnce();
    expect(showNotification).not.toHaveBeenCalled();
    expect(setAppBadge).not.toHaveBeenCalled();
  });
});
