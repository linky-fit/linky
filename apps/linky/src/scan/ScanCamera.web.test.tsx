import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render, settle, unmountAll } from "../../test/render";
import { createQrDecoder } from "./qrDecode.web";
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
  const promise = new Promise<T>((onResolve) => {
    resolve = onResolve;
  });
  return { promise, resolve };
};

let camera = pending<unknown>();
const getUserMedia = vi.fn(() => camera.promise);

beforeEach(() => {
  vi.clearAllMocks();
  camera = pending();
  vi.mocked(createQrDecoder).mockReturnValue(new Promise(() => {}));
  vi.stubGlobal("isSecureContext", true);
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia, enumerateDevices: async () => [] },
  });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
});

afterEach(() => {
  Reflect.deleteProperty(navigator, "mediaDevices");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("frees a camera that starts after the person left", async () => {
  await render(
    <ScanCamera
      active
      deviceId={null}
      onCameras={() => {}}
      onCode={async () => true}
    />,
  );
  await unmountAll();
  expect(stopTrack).not.toHaveBeenCalled();
  camera.resolve(cameraStream());
  await settle();
  expect(stopTrack).toHaveBeenCalledOnce();
});
