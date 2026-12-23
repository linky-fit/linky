import { expect, it, vi } from "vitest";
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
  proveOwnership: vi.fn(),
  postJson: vi.fn(),
}));
vi.mock("./rtc", () => ({
  createConnection: () => pc,
  microphone: () => ({ getAudioTracks: () => [{}] }),
  playRemote: vi.fn(),
  release: vi.fn(),
}));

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
