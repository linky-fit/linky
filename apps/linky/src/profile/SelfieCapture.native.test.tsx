import { LocalizedError } from "@linky-fit/linky-core/utils/localizedError";
import { useState } from "react";
import { expect, it, vi } from "vitest";
import { render, settle } from "../../test/render";
import { SelfieCapture } from "./SelfieCapture.native";

const { getCameraPermissionsAsync } = vi.hoisted(() => ({
  getCameraPermissionsAsync: vi.fn(),
}));
vi.mock("expo-camera", () => ({
  Camera: { getCameraPermissionsAsync },
  CameraView: () => null,
}));

it("closes with one explanation when the camera permission cannot be read", async () => {
  getCameraPermissionsAsync.mockRejectedValue(new Error("no activity"));
  const onError = vi.fn();
  // A new `onError` on every report, as the onboarding passes one.
  const Screen = () => {
    const [open, setOpen] = useState(true);
    const [, setError] = useState<unknown>(null);
    return open ? (
      <SelfieCapture
        onCancel={() => setOpen(false)}
        onCaptured={() => {}}
        onError={(error) => {
          onError(error);
          setError(error);
        }}
      />
    ) : null;
  };

  await render(<Screen />);
  await settle();

  expect(onError).toHaveBeenCalledExactlyOnceWith(
    new LocalizedError("scanCameraError", new Error("no activity")),
  );
  expect(getCameraPermissionsAsync).toHaveBeenCalledOnce();
});
