import { useAtomValue } from "@linky-fit/linkstr-react";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { Atom } from "effect/reactivity";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "../../test/render";

const decodes = vi.hoisted(() => ({ count: 0 }));
vi.mock("../platform/qrCamera.web", () => ({
  buildQrCameraConstraintCandidates: () => [
    { constraints: { video: true }, strategy: "any" },
  ],
  configureQrCameraTrack: async () => ({}),
}));
vi.mock("./qrDecode.web", () => ({
  createQrDecoder: async () => async () => {
    decodes.count += 1;
    return null;
  },
}));

import { ScanCamera } from "./ScanCamera.web";

interface FakeTrack {
  readyState: "live" | "ended";
  stop: () => void;
}

const tracks: FakeTrack[] = [];
const getUserMedia = vi.fn(async () => {
  const track: FakeTrack = {
    readyState: "live",
    stop: () => {
      track.readyState = "ended";
    },
  };
  tracks.push(track);
  return { getTracks: () => [track], getVideoTracks: () => [track] };
});

const activeAtom = Atom.make(true);

function Camera() {
  return (
    <ScanCamera
      active={useAtomValue(activeAtom)}
      deviceId={null}
      onCameras={() => {}}
      onCode={async () => false}
    />
  );
}

/** Lets the camera open and decode a few frames, 200 ms apart. */
const wait = (ms: number) =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));

beforeEach(() => {
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("navigator", {
    ...navigator,
    mediaDevices: { getUserMedia, enumerateDevices: async () => [] },
  });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, "readyState", "get").mockReturnValue(4);
});

afterEach(() => {
  tracks.length = 0;
  decodes.count = 0;
  getUserMedia.mockClear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the web scanner's camera", () => {
  it("opens no stream while the page is hidden", async () => {
    const registry = makeTestAppRegistry();
    registry.set(activeAtom, false);
    await render(<Camera />, registry);
    await wait(50);
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it("stops its stream and its decoding while the page is hidden, and opens a new one on return", async () => {
    const registry = makeTestAppRegistry();
    registry.set(activeAtom, true);
    await render(<Camera />, registry);
    await wait(250);
    expect(tracks.map((track) => track.readyState)).toEqual(["live"]);
    expect(decodes.count).toBeGreaterThan(0);

    await act(async () => registry.set(activeAtom, false));
    const decoded = decodes.count;
    await wait(450);
    expect(tracks.map((track) => track.readyState)).toEqual(["ended"]);
    expect(decodes.count).toBe(decoded);

    await act(async () => registry.set(activeAtom, true));
    await wait(50);
    expect(tracks.map((track) => track.readyState)).toEqual(["ended", "live"]);
  });
});
