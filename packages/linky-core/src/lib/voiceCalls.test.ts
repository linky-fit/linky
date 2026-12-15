import { describe, expect, it, vi } from "vitest";
import { Pubkey, VoiceCallId, type VoiceSignal } from "@linky-fit/linkstr";
import { createVoiceCalls, type CallView } from "./voiceCalls";
import { nowSeconds } from "../utils/time";

const peer = Pubkey.make(
  "79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798",
);
const callId = VoiceCallId.make(crypto.randomUUID());
const invite = {
  callId,
  type: "invite",
  expiresAt: nowSeconds() + 30,
} as const;

function setup(automatic = false) {
  const media = {
    automatic,
    offer: vi.fn(async () => "offer"),
    answer: vi.fn(async () => "answer"),
    connect: vi.fn(async () => {}),
    mute: vi.fn(),
    close: vi.fn(),
  };
  const open = vi.fn<Parameters<typeof createVoiceCalls>[0]["open"]>(
    async () => media,
  );
  const changed = vi.fn<(view: CallView | null) => void>();
  const ended = vi.fn();
  const sent: VoiceSignal[] = [];
  const calls = createVoiceCalls({
    open,
    send: async (_, signal) => {
      sent.push(signal);
      return true;
    },
    changed,
    ended,
  });
  return { calls, media, open, sent, changed, ended };
}

describe("voice calls", () => {
  it("repeats a cancellation once when a sleeping phone starts ringing after hangup", async () => {
    const { calls, sent } = setup();
    await calls.dial(peer);
    const late = { ...sent[0], type: "ringing" } as const;
    calls.end();
    await calls.dial(peer);
    calls.receive(peer, late);
    calls.receive(peer, late);
    expect(sent.map((s) => s.type)).toEqual([
      "invite",
      "hangup",
      "invite",
      "hangup",
    ]);
    expect(sent[3]).toMatchObject({ callId: late.callId, device: null });
    calls.end();
  });
  it("ignores expired invitations and a cancellation delivered before its invitation", () => {
    const { calls, sent } = setup();
    calls.receive(peer, { ...invite, expiresAt: nowSeconds() });
    calls.receive(peer, { ...invite, type: "hangup", device: null });
    calls.receive(peer, invite);
    expect(sent).toEqual([]);
  });
  it("accepts a live invite from a clock 20 seconds ahead but rings for at most 30 seconds", () => {
    vi.useFakeTimers();
    try {
      const { calls, open, sent } = setup();
      const ahead = { ...invite, expiresAt: nowSeconds() + 50 };
      calls.receive(peer, ahead);
      vi.advanceTimersByTime(31000);
      calls.receive(peer, ahead);
      void calls.answer();
      expect(sent.map((s) => s.type)).toEqual(["ringing"]);
      expect(open).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
  it("leaves other devices ringing if this one cannot get microphone access", async () => {
    const { calls, open, sent } = setup();
    open.mockRejectedValueOnce(new Error("Permission denied"));
    calls.receive(peer, invite);
    await calls.answer();
    expect(sent.map((s) => s.type)).toEqual(["ringing"]);
  });
  it("only opens the microphone on answer and releases it even if the caller cancelled during permission", async () => {
    const { calls, media, open, sent } = setup();
    calls.receive(peer, invite);
    expect(open).not.toHaveBeenCalled();
    const answer = calls.answer();
    calls.receive(peer, { ...invite, type: "hangup", device: null });
    await answer;
    expect(media.close).toHaveBeenCalledOnce();
    expect(sent.map((s) => s.type)).toEqual(["ringing"]);
  });
  it("selects just the first device and ignores the other's hangup and answer", async () => {
    const { calls, sent, media } = setup();
    await calls.dial(peer);
    const first = {
      ...sent[0],
      type: "accept",
      device: crypto.randomUUID(),
    } as const;
    const second = { ...first, device: crypto.randomUUID() };
    calls.receive(peer, first);
    calls.receive(peer, second);
    calls.receive(peer, { ...second, type: "hangup" });
    calls.receive(peer, { ...second, type: "answer", sdp: "wrong" });
    await Promise.resolve();
    expect(sent[1]).toMatchObject({ type: "offer", device: first.device });
    expect(media.close).not.toHaveBeenCalled();
    expect(media.connect).not.toHaveBeenCalled();
    calls.receive(peer, { ...first, type: "answer", sdp: "right" });
    expect(media.connect).toHaveBeenCalledWith("right");
    calls.end();
    expect(media.close).toHaveBeenCalledOnce();
  });
  it("stops ringing on other devices without opening their microphone", () => {
    const { calls, open, sent } = setup();
    calls.receive(peer, invite);
    calls.receive(peer, {
      ...invite,
      type: "offer",
      device: crypto.randomUUID(),
      sdp: "other",
    });
    void calls.answer();
    expect(open).not.toHaveBeenCalled();
    expect(sent.map((s) => s.type)).toEqual(["ringing"]);
  });
  it("retries a stalled Automatic setup once using only TURN on both peers", async () => {
    vi.useFakeTimers();
    try {
      const a = setup(true);
      const b = setup(true);
      a.media.offer.mockImplementationOnce(
        () =>
          new Promise((resolve) => setTimeout(() => resolve("offer"), 9000)),
      );
      await a.calls.dial(peer);
      b.calls.receive(peer, a.sent[0]);
      await b.calls.answer();
      a.calls.receive(peer, b.sent[1]);
      await vi.advanceTimersByTimeAsync(9000);
      b.calls.receive(peer, a.sent[1]);
      await vi.advanceTimersByTimeAsync(9000);
      expect(a.media.offer).toHaveBeenCalledOnce();
      a.calls.receive(peer, b.sent[2]);
      await vi.advanceTimersByTimeAsync(5100);
      expect(a.sent[2]).toMatchObject({
        type: "offer",
        revision: 1,
        relayOnly: true,
      });
      expect(a.media.offer).toHaveBeenLastCalledWith(true);
      b.calls.receive(peer, a.sent[2]);
      await vi.advanceTimersByTimeAsync(0);
      expect(b.media.answer).toHaveBeenLastCalledWith("offer", true);
      a.calls.receive(peer, b.sent[2]);
      expect(a.media.connect).toHaveBeenCalledOnce();
      a.calls.receive(peer, b.sent[3]);
      expect(a.media.connect).toHaveBeenCalledTimes(2);
      a.open.mock.calls[0][0]();
      b.open.mock.calls[0][0]();
      await vi.advanceTimersByTimeAsync(40000);
      expect(a.media.offer).toHaveBeenCalledTimes(2);
      expect(a.media.close).not.toHaveBeenCalled();
      expect(b.media.close).not.toHaveBeenCalled();
      a.calls.end();
      b.calls.end();
    } finally {
      vi.useRealTimers();
    }
  });
  it("never changes a direct-only caller to relay on a remote restart", async () => {
    const { calls, media, sent } = setup();
    await calls.dial(peer);
    const device = crypto.randomUUID();
    calls.receive(peer, { ...sent[0], type: "accept", device });
    calls.receive(peer, { ...sent[0], type: "restart", device, revision: 0 });
    expect(media.offer).toHaveBeenCalledExactlyOnceWith(false);
    calls.end();
  });
  it("reconnects only the chosen device without resetting the microphone, mute or duration", async () => {
    const { calls, media, open, sent, changed } = setup();
    await calls.dial(peer);
    const device = crypto.randomUUID();
    const base = { ...sent[0], device };
    calls.receive(peer, { ...base, type: "accept" });
    await Promise.resolve();
    calls.receive(peer, { ...base, type: "answer", sdp: "first" });
    const [connected, , interrupted] = open.mock.calls[0];
    connected();
    calls.toggleMute();
    const before = changed.mock.lastCall?.[0];
    calls.receive(peer, {
      ...base,
      type: "restart",
      revision: 0,
      device: crypto.randomUUID(),
    });
    expect(media.offer).toHaveBeenCalledOnce();
    calls.receive(peer, { ...base, type: "restart", revision: 0 });
    interrupted();
    await Promise.resolve();
    expect(sent.at(-1)).toMatchObject({ type: "offer", device, revision: 1 });
    expect(changed).toHaveBeenLastCalledWith({
      ...before,
      phase: "reconnecting",
    });
    calls.receive(peer, { ...base, type: "answer", sdp: "late" });
    expect(media.connect).toHaveBeenCalledOnce();
    calls.receive(peer, { ...base, type: "answer", sdp: "new", revision: 1 });
    expect(media.connect).toHaveBeenLastCalledWith("new");
    connected();
    expect(changed).toHaveBeenLastCalledWith(before);
    expect(open).toHaveBeenCalledOnce();
    expect(media.mute).toHaveBeenCalledExactlyOnceWith(true);
    calls.end();
  });
  it("requests a new route as callee and answers each replacement offer once", async () => {
    const { calls, open, sent, media } = setup();
    calls.receive(peer, invite);
    await calls.answer();
    const accept = sent[1];
    if (accept.type !== "accept") throw new Error("Missing accept");
    const offer = { ...accept, type: "offer", sdp: "first" } as const;
    calls.receive(peer, offer);
    await Promise.resolve();
    const [connected, , interrupted] = open.mock.calls[0];
    connected();
    interrupted();
    expect(sent.at(-1)).toMatchObject({
      type: "restart",
      device: accept.device,
      revision: 0,
    });
    const next = { ...offer, revision: 2, sdp: "new" };
    calls.receive(peer, next);
    calls.receive(peer, next);
    calls.receive(peer, { ...offer, revision: 1 });
    await Promise.resolve();
    expect(media.answer).toHaveBeenCalledTimes(2);
    expect(sent.at(-1)).toMatchObject({ type: "answer", revision: 2 });
    connected();
    calls.end();
  });
  it("retries route changes within one deadline and ignores late callbacks", async () => {
    vi.useFakeTimers();
    try {
      const { calls, media, open, sent, ended } = setup();
      await calls.dial(peer);
      const base = { ...sent[0], device: crypto.randomUUID() };
      calls.receive(peer, { ...base, type: "accept" });
      await Promise.resolve();
      calls.receive(peer, { ...base, type: "answer", sdp: "first" });
      const [connected, , interrupted] = open.mock.calls[0];
      connected();
      interrupted();
      await vi.advanceTimersByTimeAsync(24000);
      expect(media.offer.mock.calls.length).toBeGreaterThan(2);
      interrupted();
      await vi.advanceTimersByTimeAsync(21000);
      expect(ended).toHaveBeenCalledExactlyOnceWith("callFailed");
      expect(media.close).toHaveBeenCalledOnce();
      const count = sent.length;
      connected();
      interrupted();
      await vi.advanceTimersByTimeAsync(60000);
      expect(sent).toHaveLength(count);
    } finally {
      vi.useRealTimers();
    }
  });
  it("expires without extending the invitation on a repeated ring", () => {
    vi.useFakeTimers();
    try {
      const { calls, open, sent } = setup();
      calls.receive(peer, { ...invite, expiresAt: nowSeconds() + 5 });
      vi.advanceTimersByTime(4000);
      calls.receive(peer, invite);
      vi.advanceTimersByTime(1000);
      void calls.answer();
      expect(open).not.toHaveBeenCalled();
      expect(sent.map((s) => s.type)).toEqual(["ringing"]);
    } finally {
      vi.useRealTimers();
    }
  });
});
