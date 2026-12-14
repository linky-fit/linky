import { expect, it, vi } from "vitest";
import { openVoiceMedia, setSessionTurn } from "./media";

const pc: {
  localDescription: { sdp: string };
  onicecandidate: (() => void) | null;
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
vi.mock("../platform/config", () => ({}));
vi.mock("../push/pushServer", () => ({}));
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
        await vi.advanceTimersByTimeAsync(4000);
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
