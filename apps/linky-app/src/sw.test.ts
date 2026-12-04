import { Context, Effect } from "effect";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import {
  AppMessageReceived,
  encodeNpub,
  encodeNsec,
  RumorId,
  UnixSeconds,
} from "@linky-fit/linkstr";
import { createId } from "@linky-fit/linksync";
import { onchainTransferChannel } from "@linky-fit/onchain-transfer";
import type { OnchainOperator } from "@linky-fit/linky-core/lib/onchainOperator";
import { onchainTransferUpdateFixture } from "@linky-fit/linky-core/testing/onchainTransfers";

const state = vi.hoisted(() => ({
  fetchWrapEvent: vi.fn<() => Effect.Effect<unknown>>(() =>
    Effect.succeed(null),
  ),
  runConfig: vi.fn(),
  nsec: "",
}));
const operatorState = vi.hoisted((): { operator: OnchainOperator | null } => ({
  operator: null,
}));
vi.mock("./app/lib/configuredOnchainOperator", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("./app/lib/configuredOnchainOperator")
  >()),
  get onchainOperator() {
    return operatorState.operator;
  },
}));
vi.mock("@linky-fit/linkstr", async (importOriginal) => {
  const original = await importOriginal<typeof import("@linky-fit/linkstr")>();
  interface Inbox {
    fetchWrapEvent: typeof state.fetchWrapEvent;
  }
  const inbox = Context.Service<Inbox>("test/notification-inbox");
  return {
    ...original,
    WrapInbox: inbox,
    runLinkstr: (
      config: unknown,
      effect: Effect.Effect<unknown, unknown, Inbox>,
    ) => {
      state.runConfig(config);
      return Effect.runPromise(Effect.provideService(effect, inbox, state));
    },
  };
});
vi.mock("./utils/nostrRelays", () => ({
  recommendedNostrRelays: () => ["wss://configured.example"],
  ALLOW_INSECURE_LOCALHOST_RELAYS: false,
}));
vi.mock("@linky-fit/linky/platform/pushNsecStorage.web", () => ({
  getStoredPushNsec: async () => state.nsec,
}));
vi.mock("@linky-fit/linky/platform/pushDebugLog.web", () => ({
  appendPushDebugLog: vi.fn(),
  flushPushDebugLog: async () => {},
}));
vi.mock("@linky-fit/linky/platform/pushContactNamesStorage.web", () => ({
  getStoredPushContactName: async () => null,
}));
const workbox = vi.hoisted(() => ({
  precacheAndRoute: vi.fn(),
  registerRoute: vi.fn(),
  NavigationRoute: class {},
}));
vi.mock("workbox-precaching", () => ({
  precacheAndRoute: workbox.precacheAndRoute,
  createHandlerBoundToURL: vi.fn(),
}));
vi.mock("workbox-routing", () => ({
  registerRoute: workbox.registerRoute,
  NavigationRoute: workbox.NavigationRoute,
}));
vi.mock("workbox-expiration", () => ({ ExpirationPlugin: class {} }));
vi.mock("workbox-strategies", () => ({ CacheFirst: class {} }));

const recipient = makeIdentity();
const data = {
  outerEventId: "a".repeat(64),
  recipientPubkey: recipient.pubkey,
  relayHints: ["wss://attacker.example", "ws://192.168.1.1"],
};
const handlers = new Map<string, (event: unknown) => void>();
const showNotification = vi.fn(async () => {});
const openWindow = vi
  .fn<(url: string) => Promise<void>>()
  .mockResolvedValue(undefined);
const postMessage = vi.fn();
const navigate = vi
  .fn<(url: string) => Promise<void>>()
  .mockResolvedValue(undefined);
const focus = vi.fn(async () => {});
const client = { url: "https://app.linky.fit", postMessage, navigate, focus };
const matchAll = vi.fn(async () => [client]);

async function dispatch(type: string, properties: object) {
  const pending: Promise<void>[] = [];
  const handler = handlers.get(type);
  expect(handler).toBeDefined();
  handler?.({
    ...properties,
    waitUntil: (promise: Promise<void>) => pending.push(promise),
  });
  await Promise.all(pending);
}

beforeEach(async () => {
  vi.clearAllMocks();
  matchAll.mockResolvedValue([]);
  state.nsec = encodeNsec(recipient.secretKey);
  vi.stubGlobal("self", {
    addEventListener: (type: string, callback: (event: unknown) => void) =>
      handlers.set(type, callback),
    clients: { matchAll, openWindow },
    registration: { showNotification },
    navigator: { language: "en" },
    location: { origin: "https://app.linky.fit" },
  });
  await import("./sw");
});

describe("bundle routing", () => {
  const loadWorker = async (origin: string) => {
    vi.stubGlobal("self", { ...self, location: { origin } });
    vi.resetModules();
    workbox.precacheAndRoute.mockClear();
    workbox.registerRoute.mockClear();
    await import("./sw");
  };
  const routesNavigations = () =>
    workbox.registerRoute.mock.calls.some(
      ([route]) => route instanceof workbox.NavigationRoute,
    );

  it("precaches the bundle and serves navigations from it on the web", async () => {
    await loadWorker("https://app.linky.fit");

    expect(workbox.precacheAndRoute).toHaveBeenCalled();
    expect(routesNavigations()).toBe(true);
  });

  it("leaves bundle selection to the Android shell but still serves SPAYD files", async () => {
    await loadWorker("https://localhost");

    expect(workbox.precacheAndRoute).not.toHaveBeenCalled();
    expect(routesNavigations()).toBe(false);
    const spaydUrl = new URL("https://localhost/platba.spayd?data=SPD");
    expect(
      workbox.registerRoute.mock.calls.some(
        ([match]) =>
          typeof match === "function" &&
          match({ url: spaydUrl, request: { destination: "document" } }),
      ),
    ).toBe(true);
  });
});

describe("notification relay routing", () => {
  it("fetches background pushes only from configured relays and strips legacy hints", async () => {
    await dispatch("push", {
      data: { json: () => ({ body: "New message", data }) },
    });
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
  });

  it.each([false, true])(
    "opens a notification with warm client=%s without forwarding legacy hints",
    async (warm) => {
      matchAll.mockResolvedValue(warm ? [client] : []);
      await dispatch("notificationclick", {
        notification: { data, close: vi.fn() },
      });
      const detail = {
        route: "#contacts",
        outerEventId: data.outerEventId,
        recipientPubkey: data.recipientPubkey,
      };
      const url = `/#contacts?${new URLSearchParams({ notificationOpen: JSON.stringify(detail) })}`;
      if (warm) {
        expect(postMessage).toHaveBeenCalledWith({
          type: "notification-open",
          detail,
        });
        expect(navigate).toHaveBeenCalledWith(url);
        expect(focus).toHaveBeenCalled();
      } else {
        expect(openWindow).toHaveBeenCalledWith(url);
      }
    },
  );
});

describe("on-chain transfer pushes", () => {
  it("tells what an update of the on-chain operator means, without naming the sender", async () => {
    const operator = makeIdentity();
    operatorState.operator = {
      npub: encodeNpub(operator.pubkey),
      pubkey: operator.pubkey,
    };
    const update = onchainTransferUpdateFixture(createId<"OnchainTransfer">(), {
      revision: 3,
      status: "completed",
    });
    state.fetchWrapEvent.mockReturnValueOnce(
      Effect.succeed(
        new AppMessageReceived({
          messageId: RumorId.make("c".repeat(64)),
          from: operator.pubkey,
          app: onchainTransferChannel.app,
          content: onchainTransferChannel.draft(recipient.pubkey, update)
            .content,
          clientId: null,
          sentAt: UnixSeconds.make(1_700_000_000),
        }),
      ),
    );

    await dispatch("push", {
      data: { json: () => ({ body: "Nová aktivita v Linky", data }) },
    });

    expect(showNotification).toHaveBeenCalledWith(
      expect.not.stringContaining(operator.pubkey.slice(0, 10)),
      expect.objectContaining({
        body: "Your on-chain transaction is complete",
        data: {
          outerEventId: data.outerEventId,
          recipientPubkey: data.recipientPubkey,
        },
      }),
    );
    operatorState.operator = null;
  });
});
