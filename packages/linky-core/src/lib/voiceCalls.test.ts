import { describe, expect, it, vi } from "vitest";
import { Pubkey, VoiceCallId, type VoiceSignal } from "@linky-fit/linkstr";
import { createVoiceCalls, type VoiceMedia } from "./voiceCalls";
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

function setup() {
  const media = {
    offer: vi.fn(async () => "offer"),
    answer: vi.fn(async () => "answer"),
    connect: vi.fn(async () => {}),
    mute: vi.fn(),
    close: vi.fn(),
  };
  const open = vi.fn<() => Promise<VoiceMedia>>(async () => media);
  const sent: VoiceSignal[] = [];
  const calls = createVoiceCalls({
    open,
    send: async (_, signal) => {
      sent.push(signal);
      return true;
    },
    changed: vi.fn(),
    ended: vi.fn(),
  });
  return { calls, media, open, sent };
}

describe("voice calls", () => {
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
