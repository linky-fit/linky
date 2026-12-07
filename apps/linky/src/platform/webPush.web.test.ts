// @vitest-environment jsdom
import { encodeNsec } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { configurePushServer, registerPushNotifications } from "./webPush.web";

vi.mock("./pushDebugLog.web", () => ({
  appendPushDebugLog: vi.fn(),
}));

const { secretKey: SECRET_KEY } = makeIdentity();
const NSEC = encodeNsec(SECRET_KEY);
const VAPID_KEY = "AQID";

let originalServiceWorkerDescriptor: PropertyDescriptor | undefined;
let subscribeSucceeds: boolean;

const createSubscription = (endpoint: string) => ({
  endpoint,
  expirationTime: null,
  getKey: vi.fn((name: PushEncryptionKeyName) => {
    return new Uint8Array(name === "auth" ? [4, 5] : [6, 7]).buffer;
  }),
  options: {
    applicationServerKey: new Uint8Array([1, 2, 3]).buffer,
    userVisibleOnly: true,
  },
});

const installServiceWorker = (
  subscription: ReturnType<typeof createSubscription>,
) => {
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: {
      ready: Promise.resolve({
        active: {},
        pushManager: {
          getSubscription: vi.fn().mockResolvedValue(subscription),
          subscribe: vi.fn().mockResolvedValue(subscription),
        },
      }),
    },
  });
};

const readRequestUrl = (input: RequestInfo | URL): string => {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.toString();
  return input.url;
};

beforeEach(() => {
  localStorage.clear();
  originalServiceWorkerDescriptor = Object.getOwnPropertyDescriptor(
    navigator,
    "serviceWorker",
  );
  subscribeSucceeds = true;
  configurePushServer("https://push.example");

  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL): Promise<Response> => {
      const url = readRequestUrl(input);
      if (url.endsWith("/vapid-public-key")) {
        return Response.json({ vapidPublicKey: VAPID_KEY });
      }
      if (url.endsWith("/auth/challenge")) {
        return Response.json({
          action: "subscribe",
          challenge: "challenge-subscribe",
          expiresAt: Date.now() + 60_000,
          pubkey: makeIdentity().pubkey,
        });
      }
      if (url.endsWith("/subscribe")) {
        return new Response(subscribeSucceeds ? "" : "registration failed", {
          status: subscribeSucceeds ? 200 : 500,
        });
      }
      return new Response("", { status: 404 });
    }),
  );
});

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  if (originalServiceWorkerDescriptor) {
    Object.defineProperty(
      navigator,
      "serviceWorker",
      originalServiceWorkerDescriptor,
    );
  } else {
    Reflect.deleteProperty(navigator, "serviceWorker");
  }
});

describe("registerPushNotifications browser lifecycle", () => {
  it("does not overwrite stored registration identity after server failure", async () => {
    localStorage.setItem(
      "linky.push_subscription_endpoint",
      "https://push.example/previous",
    );
    localStorage.setItem("linky.push_subscription_pubkey", "previous-pubkey");
    installServiceWorker(createSubscription("https://push.example/current"));
    subscribeSucceeds = false;

    const result = await registerPushNotifications(NSEC);

    expect(result.success).toBe(false);
    expect(localStorage.getItem("linky.push_subscription_endpoint")).toBe(
      "https://push.example/previous",
    );
    expect(localStorage.getItem("linky.push_subscription_pubkey")).toBe(
      "previous-pubkey",
    );
  });
});
