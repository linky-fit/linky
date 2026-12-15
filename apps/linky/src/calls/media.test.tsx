import { expect, it, vi } from "vitest";
import { proveOwnership, postJson } from "../push/pushServer";
import { openVoiceMedia, setSessionTurn } from "./media";

const pc: {
  localDescription: { sdp: string };
  onicecandidate: (() => void) | null;
  setLocalDescription: ReturnType<typeof vi.fn>;
} = vi.hoisted(() => ({
  iceGatheringState: "complete",
  localDescription: { sdp: "v=0" },
  onicecandidate: null,
  setLocalDescription: vi.fn(),
  setRemoteDescription: vi.fn(),
  addTrack: vi.fn(),
  close: vi.fn(),
}));
vi.mock("react-native", () => ({ Platform: { OS: "android" } }));
vi.mock("../platform/config", () => ({
  pushServerUrl: "https://push.test",
  turnHost: "turn.test",
  localTurn: false,
}));
vi.mock("../push/pushServer", () => ({
  proveOwnership: vi.fn(async () => ({ proof: { pubkey: "test" } })),
  postJson: vi.fn(async () =>
    Response.json({ username: "test", credential: "test" }),
  ),
}));
vi.mock("./rtc", () => ({
  createConnection: () => pc,
  microphone: () => ({ getAudioTracks: () => [{}] }),
  playRemote: vi.fn(),
  release: vi.fn(),
}));

it.each(["late relay", "no relay"])(
  "answers after premature Android ICE completion with %s",
  async (scenario) => {
    vi.useFakeTimers();
    pc.localDescription.sdp = "v=0";
    setSessionTurn({
      urls: "turn:localhost",
      username: "test",
      credential: "test",
    });
    const media = await openVoiceMedia(
      "automatic",
      "",
      vi.fn(),
      vi.fn(),
      vi.fn(),
    );
    try {
      const answer = media.answer("offer");
      await vi.advanceTimersByTimeAsync(0);
      pc.localDescription.sdp += "\na=candidate:1 typ host";
      pc.onicecandidate?.();
      expect(pc.onicecandidate).toBeTypeOf("function");
      if (scenario === "late relay") {
        pc.localDescription.sdp += "\na=candidate:2 typ relay";
        pc.onicecandidate?.();
        expect(await answer).toContain("typ relay");
      } else {
        await vi.advanceTimersByTimeAsync(500);
        expect(pc.onicecandidate).toBeNull();
        expect(await answer).toContain("typ host");
      }
      expect(pc.onicecandidate).toBeNull();
    } finally {
      media.close();
      setSessionTurn(null);
      vi.useRealTimers();
    }
  },
);

it("retains a private relay candidate delivered before the Android description resolves", async () => {
  const gathered = "v=0\na=candidate:1 typ relay";
  pc.setLocalDescription.mockImplementationOnce(() => {
    pc.localDescription.sdp = gathered;
    pc.onicecandidate?.();
    pc.localDescription.sdp = "v=0";
  });
  setSessionTurn({
    urls: "turn:localhost",
    username: "test",
    credential: "test",
  });
  const media = await openVoiceMedia("private", "", vi.fn(), vi.fn(), vi.fn());
  try {
    expect(await media.offer()).toBe(gathered);
  } finally {
    media.close();
    setSessionTurn(null);
  }
});

it("prepares TURN credentials during signaling and refreshes them on retry", async () => {
  pc.localDescription.sdp = "v=0\na=candidate:1 typ relay";
  const media = await openVoiceMedia("private", "", vi.fn(), vi.fn(), vi.fn());
  try {
    expect(proveOwnership).toHaveBeenCalledOnce();
    await media.offer();
    expect(postJson).toHaveBeenCalledOnce();
    await media.offer(true);
    expect(postJson).toHaveBeenCalledTimes(2);
  } finally {
    media.close();
  }
});
