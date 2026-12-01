import { useAtomValue } from "@linky-fit/linkstr-react";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { Atom } from "effect/reactivity";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "../../test/render";

const decodes = vi.hoisted(
  (): { count: number; next: () => Promise<string | null> } => ({
    count: 0,
    next: async () => null,
  }),
);
vi.mock("../platform/qrCamera.web", () => ({
  buildQrCameraConstraintCandidates: () => [
    { constraints: { video: true }, strategy: "any" },
  ],
  configureQrCameraTrack: async () => ({}),
}));
vi.mock("./qrDecode.web", () => ({
  createQrDecoder: async () => async () => {
    decodes.count += 1;
    return decodes.next();
  },
}));

import { ScanCamera } from "./ScanCamera.web";
import type { ScanCameraProps } from "./scanCameraProps";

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
const onCode = vi.fn<ScanCameraProps["onCode"]>(async () => false);

function Camera() {
  return (
    <ScanCamera
      active={useAtomValue(activeAtom)}
      deviceId={null}
      onCameras={() => {}}
      onCode={onCode}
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
  decodes.next = async () => null;
  getUserMedia.mockClear();
  onCode.mockClear();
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

  it("hands on no code a frame decoded after the page was hidden", async () => {
    let answer: (value: string) => void = () => {};
    decodes.next = () =>
      new Promise<string>((resolve) => {
        answer = resolve;
      });
    const registry = makeTestAppRegistry();
    registry.set(activeAtom, true);
    await render(<Camera />, registry);
    await wait(50);
    expect(decodes.count).toBe(1);

    await act(async () => registry.set(activeAtom, false));
    await act(async () => answer("cashu:cashuBtoken"));
    await wait(250);

    expect(tracks.map((track) => track.readyState)).toEqual(["ended"]);
    expect(onCode).not.toHaveBeenCalled();
  });

  it("hands on the code it decodes while the page is visible", async () => {
    decodes.next = async () => "cashu:cashuBtoken";
    const registry = makeTestAppRegistry();
    registry.set(activeAtom, true);
    await render(<Camera />, registry);
    await wait(50);

    expect(onCode).toHaveBeenCalledWith("cashu:cashuBtoken");
  });

  it("hands on no code a frame decoded after the page was hidden, before the camera stopped", async () => {
    let answer: (value: string) => void = () => {};
    decodes.next = () =>
      new Promise<string>((resolve) => {
        answer = resolve;
      });
    const registry = makeTestAppRegistry();
    registry.set(activeAtom, true);
    await render(<Camera />, registry);
    await wait(50);
    expect(decodes.count).toBe(1);

    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    await act(async () => answer("cashu:cashuBtoken"));

    expect(onCode).not.toHaveBeenCalled();
  });

  it("shows the camera again when a return to the page opens it after a failure", async () => {
    getUserMedia.mockRejectedValueOnce(
      Object.assign(new Error("busy"), { name: "NotReadableError" }),
    );
    const registry = makeTestAppRegistry();
    registry.set(activeAtom, true);
    const container = await render(<Camera />, registry);
    await wait(50);
    expect(container.querySelector("video")).toBeNull();

    await act(async () => registry.set(activeAtom, false));
    await act(async () => registry.set(activeAtom, true));
    await wait(250);

    const video = container.querySelector("video");
    expect(video).not.toBeNull();
    expect(tracks.map((track) => track.readyState)).toEqual(["live"]);
    expect(decodes.count).toBeGreaterThan(0);
  });
});
