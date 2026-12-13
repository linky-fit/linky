import { readField } from "@linky-fit/linky-core/utils/unknown";
import { asNonEmptyString } from "@linky-fit/linky-core/utils/validation";

const RES = { height: { ideal: 720 }, width: { ideal: 1280 } };

export const buildQrCameraConstraintCandidates = (deviceId: string | null) => [
  ...(deviceId
    ? [
        {
          constraints: {
            audio: false,
            video: { ...RES, deviceId: { exact: deviceId } },
          },
          strategy: "device-exact" as const,
        },
      ]
    : []),
  {
    constraints: {
      audio: false,
      video: { ...RES, facingMode: { exact: "environment" } },
    },
    strategy: "rear-exact" as const,
  },
  {
    constraints: {
      audio: false,
      video: { ...RES, facingMode: { ideal: "environment" } },
    },
    strategy: "rear-ideal" as const,
  },
  {
    constraints: { audio: false, video: RES },
    strategy: "any-camera" as const,
  },
];

const num = (src: unknown, k: string) => {
  const v = readField(src, k);
  return typeof v === "number" && Number.isFinite(v) ? v : null;
};

export const configureQrCameraTrack = async (track: {
  applyConstraints(c?: MediaTrackConstraints): Promise<void>;
  getCapabilities(): unknown;
  getSettings(): unknown;
  readonly label: string;
}): Promise<Record<string, unknown>> => {
  let caps: unknown = null;
  let settings: unknown = null;
  try {
    caps = track.getCapabilities();
  } catch {
    // ignore
  }
  const raw =
    typeof caps === "object" && caps ? Reflect.get(caps, "focusMode") : null;
  const supportedFocusModes = Array.isArray(raw)
    ? raw.filter((m: unknown): m is string => typeof m === "string")
    : [];
  let continuousFocusRequested = false;
  if (supportedFocusModes.includes("continuous")) {
    const c: MediaTrackConstraintSet & { focusMode?: string } = {
      focusMode: "continuous",
    };
    try {
      await track.applyConstraints({ advanced: [c] });
      continuousFocusRequested = true;
    } catch {
      // ignore
    }
  }
  try {
    settings = track.getSettings();
  } catch {
    // ignore
  }
  return {
    continuousFocusRequested,
    deviceId: asNonEmptyString(readField(settings, "deviceId")),
    facingMode: asNonEmptyString(readField(settings, "facingMode")),
    focusMode: asNonEmptyString(readField(settings, "focusMode")),
    frameRate: num(settings, "frameRate"),
    height: num(settings, "height"),
    label: track.label || null,
    supportedFocusModes,
    width: num(settings, "width"),
  };
};
