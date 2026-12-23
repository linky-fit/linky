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

function setup() {
  const media = {
    automatic: false,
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
  const sent: VoiceSignal[] = [];
  const calls = createVoiceCalls({
    open,
    send: async (_, signal) => {
      sent.push(signal);
      return true;
    },
    changed,
    ended: () => {},
  });
  return { calls, media, open, sent, changed };
}

describe("voice calls", () => {
  it("ignores expired invitations and a cancellation delivered before its invitation", () => {
    const { calls, sent } = setup();
    calls.receive(peer, { ...invite, expiresAt: nowSeconds() });
    calls.receive(peer, { ...invite, type: "hangup", device: null });
    calls.receive(peer, invite);
    expect(sent).toEqual([]);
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
});
