import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render, settle, unmountAll } from "../../test/render";
import { createQrDecoder, type QrDecoder } from "./qrDecode.web";
import { ScanCamera } from "./ScanCamera.web";

vi.mock("./qrDecode.web", () => ({ createQrDecoder: vi.fn() }));

const stopTrack = vi.fn();
const cameraStream = () => {
  const track = {
    stop: stopTrack,
    label: "Back camera",
    getCapabilities: () => ({}),
    getSettings: () => ({ deviceId: "back" }),
  };
  return { getTracks: () => [track], getVideoTracks: () => [track] };
};

const pending = <T,>() => {
  let resolve: (value: T) => void = () => {};
  let reject: (cause: Error) => void = () => {};
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
};

let camera = pending<unknown>();
let decoder = pending<QrDecoder>();
const getUserMedia = vi.fn(() => camera.promise);

const openScanner = async (onCode = vi.fn(async () => true)) => ({
  onCode,
  container: await render(
    <ScanCamera active deviceId={null} onCameras={() => {}} onCode={onCode} />,
  ),
});

beforeEach(() => {
  vi.clearAllMocks();
  camera = pending();
  decoder = pending();
  vi.mocked(createQrDecoder).mockImplementation(() => decoder.promise);
  vi.stubGlobal("isSecureContext", true);
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia, enumerateDevices: async () => [] },
  });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, "readyState", "get").mockReturnValue(4);
});

afterEach(() => {
  Reflect.deleteProperty(navigator, "mediaDevices");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("loads the decoder while the camera is still starting, then reads a code", async () => {
  const { onCode } = await openScanner();
  expect(getUserMedia).toHaveBeenCalledOnce();
  expect(createQrDecoder).toHaveBeenCalledOnce();

  await act(async () => decoder.resolve(async () => "lnbc1"));
  expect(onCode).not.toHaveBeenCalled();
  await act(async () => camera.resolve(cameraStream()));
  await settle();
  expect(onCode).toHaveBeenCalledExactlyOnceWith("lnbc1");
});

it("shows the picture while the decoder is still loading and frees the camera on leaving", async () => {
  const { container, onCode } = await openScanner();
  const stream = cameraStream();
  await act(async () => camera.resolve(stream));
  await settle();
  expect(container.querySelector("video")?.srcObject).toBe(stream);

  await unmountAll();
  expect(stopTrack).toHaveBeenCalledOnce();
  decoder.resolve(async () => "lnbc1");
  await settle();
  expect(onCode).not.toHaveBeenCalled();
});

it("frees a camera that starts after the person left", async () => {
  await openScanner();
  await unmountAll();
  expect(stopTrack).not.toHaveBeenCalled();
  camera.resolve(cameraStream());
  await settle();
  expect(stopTrack).toHaveBeenCalledOnce();
});

it.each([
  ["NotAllowedError", "Camera permission denied"],
  ["NotFoundError", "Camera not available"],
])(
  "explains %s even when the decoder fails to load too",
  async (name, message) => {
    const { container } = await openScanner();
    await act(async () => decoder.reject(new Error("offline")));
    await act(async () => camera.reject(new DOMException("", name)));
    await settle();
    expect(container.textContent).toContain(message);
  },
);
