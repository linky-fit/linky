import { Context, Effect } from "effect";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import {
  AppMessageReceived,
  encodeNpub,
  encodeNsec,
  RelayUrl,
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
vi.mock("./pushNsecStorage.web", () => ({
  getStoredPushNsec: async () => state.nsec,
}));
vi.mock("./pushDebugLog.web", () => ({
  appendPushDebugLog: vi.fn(),
  flushPushDebugLog: async () => {},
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
const client = { url: "https://app.linky.fit", postMessage: vi.fn() };
const matchAll = vi.fn(async (): Promise<object[]> => [client]);

/** The rules the Expo build of the worker opts into; the Vite build passes none. */
const rules = {
  openInRunningAppByMessage: false,
  onlyOwnIdentity: false,
  reportPushOutcomes: false,
};

async function loadConfiguredWorker() {
  const { configureServiceWorker } = await import("./sw.web");
  configureServiceWorker({
    precacheManifest: [{ url: "index.html", revision: "1" }],
    readRelays: () => [RelayUrl.make("wss://configured.example")],
    allowInsecureLocalhostRelays: false,
    get onchainOperator() {
      return operatorState.operator;
    },
    get openInRunningAppByMessage() {
      return rules.openInRunningAppByMessage;
    },
    get onlyOwnIdentity() {
      return rules.onlyOwnIdentity;
    },
    get reportPushOutcomes() {
      return rules.reportPushOutcomes;
    },
  });
}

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
    clients: { matchAll },
    registration: { showNotification },
    navigator: { language: "en" },
    location: { origin: "https://app.linky.fit" },
  });
  await loadConfiguredWorker();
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

describe("the Expo build's rules", () => {
  beforeEach(() => {
    Object.assign(rules, {
      openInRunningAppByMessage: true,
      onlyOwnIdentity: true,
      reportPushOutcomes: true,
    });
    return () => {
      Object.assign(rules, {
        openInRunningAppByMessage: false,
        onlyOwnIdentity: false,
        reportPushOutcomes: false,
      });
    };
  });
  const push = () =>
    dispatch("push", {
      data: { json: () => ({ body: "Nová aktivita v Linky", data }) },
    });
  const hiddenClient = { ...client, focused: false, visibilityState: "hidden" };

  it.each([
    ["another identity", () => encodeNsec(makeIdentity().secretKey)],
    ["no identity", () => ""],
  ])("shows nothing for a push while the device runs %s", async (_, nsec) => {
    state.nsec = nsec();
    matchAll.mockResolvedValue([hiddenClient]);
    await push();
    expect(state.fetchWrapEvent).not.toHaveBeenCalled();
    expect(showNotification).not.toHaveBeenCalled();
  });

  it("shows nothing read under an identity the device left while the wrap was fetched, and badges nothing", async () => {
    const setAppBadge = vi.fn(async () => {});
    vi.stubGlobal("navigator", { setAppBadge });
    matchAll.mockResolvedValue([hiddenClient]);
    state.fetchWrapEvent.mockImplementationOnce(() => {
      state.nsec = encodeNsec(makeIdentity().secretKey);
      return Effect.succeed(null);
    });
    await push();
    expect(state.fetchWrapEvent).toHaveBeenCalledOnce();
    expect(showNotification).not.toHaveBeenCalled();
    expect(setAppBadge).not.toHaveBeenCalled();
  });

  it("suppresses a push a visible app already shows, without reading it", async () => {
    matchAll.mockResolvedValue([
      { ...client, focused: true, visibilityState: "visible" },
    ]);
    await push();
    expect(showNotification).not.toHaveBeenCalled();
    expect(state.fetchWrapEvent).not.toHaveBeenCalled();
  });
});
