import { installDistribution } from "@linky-fit/linky-core/platform/features";
import { encodeNsec, VoiceCallId, voiceSignals } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { createVoiceCalls } from "@linky-fit/linky-core/lib/voiceCalls";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
import { describe, expect, it, vi } from "vitest";
import type { Action } from "./voiceModule.native";

const phone = vi.hoisted(() => ({
  platform: { OS: "ios" },
  disable: vi.fn(),
  remove: vi.fn(),
  show: vi.fn(async () => {}),
  end: vi.fn(async () => {}),
  open: vi.fn(),
  fetch: vi.fn(),
  dispose: vi.fn(),
  context: vi.fn(),
  read: vi.fn(),
  notify: () => {},
  actions: new Array<Action>(),
}));
vi.mock("react-native", () => ({
  Platform: phone.platform,
  AppState: {
    currentState: "background",
    addEventListener: () => ({ remove: phone.remove }),
  },
}));
vi.mock("react-native-webrtc", () => ({ RTCAudioSession: {} }));
vi.mock("expo-notifications", () => ({}));
vi.mock("./voiceModule.native", () => ({
  voice: {
    disable: phone.disable,
    show: phone.show,
    end: phone.end,
    addListener: (_: string, notify: () => void) => {
      phone.notify = notify;
    },
    drain: async () => phone.actions.splice(0),
  },
}));
vi.mock("./media", () => ({
  readVoiceMode: () => "private",
  openVoiceMedia: phone.open,
}));
vi.mock("../platform/config", () => ({ appConfig: { nostrRelays: {} } }));
vi.mock("../platform/deviceStorage.native", () => ({
  deviceKv: { getItem: () => null, setItem: vi.fn() },
}));
vi.mock("../platform/secretStore.native", () => ({
  deviceSecretStore: { read: phone.read },
}));
vi.mock("../push/notificationContextFile.native", () => ({
  readNotificationContext: phone.context,
}));
vi.mock("@linky-fit/linkstr", async (original) => ({
  ...(await original<typeof import("@linky-fit/linkstr")>()),
  makeLinkstrRuntime: () => ({
    runPromise: phone.fetch,
    dispose: phone.dispose,
  }),
}));

const { listenToCalls, showSystemCall, wakeCall } =
  await import("./system.native");
const me = makeIdentity();
const caller = makeIdentity();
const wrapId = "a".repeat(64);
const context = {
  recipientPubkey: me.pubkey,
  acceptCalls: true,
  contactNames: { [caller.pubkey]: "Robin" },
  blockedPubkeys: [],
  readRelays: [],
};
phone.read.mockResolvedValue(encodeNsec(me.secretKey));
phone.context.mockResolvedValue(context);
installDistribution("iosMarketplace");
listenToCalls();

function invitation(id: string) {
  const signal = {
    type: "invite",
    callId: VoiceCallId.make(id),
    expiresAt: nowSeconds() + 30,
  } as const;
  return {
    _tag: "AppMessageReceived",
    from: caller.pubkey,
    ...voiceSignals.draft(me.pubkey, signal),
  };
}

describe("native calls before the app mounts", () => {
  it.each(["appStore", "testFlight", "unknown"] as const)(
    "skips the system listener and rejects a cached wake before reading credentials on %s",
    async (source) => {
      installDistribution(source);
      const id = crypto.randomUUID();
      const notify = phone.notify;
      phone.disable.mockClear();
      try {
        listenToCalls();
        expect(phone.notify).toBe(notify);
        expect(phone.disable).toHaveBeenCalled();
        await wakeCall(id, wrapId);
        expect(phone.end).toHaveBeenCalledWith(id);
        expect(phone.context).not.toHaveBeenCalled();
        expect(phone.read).not.toHaveBeenCalled();
        expect(phone.open).not.toHaveBeenCalled();
      } finally {
        installDistribution("iosMarketplace");
      }
    },
  );

  it("drops a late push after the user stops accepting calls", async () => {
    const id = crypto.randomUUID();
    phone.context.mockResolvedValueOnce({ ...context, acceptCalls: false });
    await wakeCall(id, wrapId);
    expect(phone.end).toHaveBeenCalledWith(id);
    expect(phone.fetch).not.toHaveBeenCalled();
    expect(phone.show).not.toHaveBeenCalled();
  });

  it("ends blocked and mismatched wakes without showing a caller or opening the microphone", async () => {
    const id = crypto.randomUUID();
    phone.fetch.mockResolvedValueOnce(invitation(id));
    phone.context.mockResolvedValueOnce({
      ...context,
      blockedPubkeys: [caller.pubkey],
    });
    await wakeCall(id, wrapId);
    phone.fetch.mockResolvedValueOnce(invitation(crypto.randomUUID()));
    await wakeCall(id, wrapId);
    expect(phone.end).toHaveBeenCalledWith(id);
    expect(phone.dispose).toHaveBeenCalledTimes(2);
    expect(phone.show).not.toHaveBeenCalled();
    expect(phone.open).not.toHaveBeenCalled();
  });

  it("waits for the authenticated invitation before honoring a queued answer and ignores late controls", async () => {
    const id = crypto.randomUUID();
    const close = vi.fn();
    phone.open.mockResolvedValue({ close });
    phone.fetch.mockResolvedValue(invitation(id));
    phone.actions.push(
      { kind: "wake", id, wrapId },
      { kind: "answer", id, wrapId },
      { kind: "mute", id, wrapId },
    );
    phone.notify();
    expect(phone.open).not.toHaveBeenCalled();
    await vi.waitFor(() =>
      expect(phone.show).toHaveBeenCalledWith(
        id,
        "Robin",
        "connecting",
        true,
        false,
      ),
    );
    expect(phone.open).toHaveBeenCalledTimes(1);
    phone.actions.push({ kind: "end", id: crypto.randomUUID(), wrapId });
    phone.notify();
    await Promise.resolve();
    expect(close).not.toHaveBeenCalled();
    phone.actions.push({ kind: "end", id, wrapId });
    phone.notify();
    await vi.waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    phone.show.mockClear();
    await wakeCall(id, wrapId);
    expect(phone.show).not.toHaveBeenCalled();
  });

  it("keeps the Android push task alive when a relay invite arrives first", async () => {
    installDistribution("android");
    phone.platform.OS = "android";
    const callId = VoiceCallId.make(crypto.randomUUID());
    const calls = createVoiceCalls({
      open: phone.open,
      send: async () => true,
      changed: (view) => showSystemCall(view ? { calls, view } : null, "Robin"),
      ended: vi.fn(),
    });
    try {
      calls.receive(caller.pubkey, {
        type: "invite",
        callId,
        expiresAt: nowSeconds() + 30,
      });
      const done = vi.fn();
      const task = wakeCall(callId, wrapId).then(done);
      await wakeCall(crypto.randomUUID(), wrapId);
      expect(done).not.toHaveBeenCalled();
      calls.dismiss();
      await task;
      expect(phone.remove).toHaveBeenCalledOnce();
    } finally {
      calls.end();
      phone.platform.OS = "ios";
      installDistribution("iosMarketplace");
    }
  });
});
