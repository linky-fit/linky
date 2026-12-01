import type { I18nKey } from "@linky-fit/linky-core/i18n/index";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { CameraPreview } from "@linky-fit/ui";
import { useEffect, useRef, useState } from "react";
import {
  buildQrCameraConstraintCandidates,
  configureQrCameraTrack,
} from "../platform/qrCamera.web";
import { createQrDecoder } from "./qrDecode.web";
import type { ScanCameraProps } from "./scanCameraProps";
import { ScanCameraNotice } from "./ScanCameraNotice";

/** Camera frames are decoded at most this often, as in the Vite app. */
const DECODE_INTERVAL_MS = 200;
/** Frames are read at this longer side, as in the Vite app. */
const MAX_QR_DECODE_SIDE = 640;

const stopStream = (stream: MediaStream | null) => {
  for (const track of stream?.getTracks() ?? []) track.stop();
};

const errorName = (error: unknown): string =>
  typeof error === "object" && error !== null
    ? String(Reflect.get(error, "name") ?? "")
    : "";

const failureOf = (error: unknown): I18nKey => {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return errorName(error) === "NotAllowedError" ||
    /permission|denied/i.test(message)
    ? "scanPermissionDenied"
    : "scanCameraError";
};

/** Tries the Vite app's camera choices in order; a refused permission ends the search. */
const openCamera = async (
  media: MediaDevices,
  deviceId: string | null,
): Promise<{ stream: MediaStream; strategy: string }> => {
  let lastError: unknown = null;
  for (const candidate of buildQrCameraConstraintCandidates(deviceId)) {
    try {
      const stream = await media.getUserMedia(candidate.constraints);
      return { stream, strategy: candidate.strategy };
    } catch (error) {
      lastError = error;
      if (errorName(error) === "NotAllowedError") throw error;
    }
  }
  throw lastError ?? new Error("No camera matched the constraints");
};

/** The browser camera, decoded with the Vite app's decoder every 200 ms until the scan has its result. */
export function ScanCamera({
  active,
  deviceId,
  onCameras,
  onCode,
}: ScanCameraProps) {
  const { t } = useTranslation();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [failure, setFailure] = useState<I18nKey | null>(null);
  const onCodeRef = useRef(onCode);
  const onCamerasRef = useRef(onCameras);
  useEffect(() => {
    onCodeRef.current = onCode;
    onCamerasRef.current = onCameras;
  });

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const media: MediaDevices | undefined = navigator.mediaDevices;

    const start = async () => {
      setFailure(null);
      if (!media?.getUserMedia) {
        setFailure("scanCameraError");
        return;
      }
      if (!globalThis.isSecureContext) {
        setFailure("scanRequiresHttps");
        return;
      }
      try {
        const opened = await openCamera(media, deviceId);
        stream = opened.stream;
        // A stream that arrives after the scanner closed is stopped here, the cleanup having run without it.
        if (cancelled) return stopStream(stream);
        const track = stream.getVideoTracks()[0];
        const details = track ? await configureQrCameraTrack(track) : {};
        const devices = await media.enumerateDevices().catch(() => []);
        if (cancelled) return stopStream(stream);
        const current = Reflect.get(details, "deviceId");
        onCamerasRef.current({
          ids: devices
            .filter((device) => device.kind === "videoinput")
            .map((device) => device.deviceId),
          current: typeof current === "string" ? current : null,
        });
        const video = videoRef.current;
        if (video === null) return stopStream(stream);
        video.srcObject = stream;
        await video.play().catch(() => undefined);
        const decode = await createQrDecoder(MAX_QR_DECODE_SIDE);
        const tick = async () => {
          if (cancelled) return;
          if (video.readyState >= 2) {
            const value = await decode(
              video,
              video.videoWidth,
              video.videoHeight,
            ).catch(() => null);
            if (cancelled) return;
            if (
              value !== null &&
              document.visibilityState === "visible" &&
              (await onCodeRef.current(value))
            )
              return;
          }
          if (!cancelled)
            timer = setTimeout(() => void tick(), DECODE_INTERVAL_MS);
        };
        void tick();
      } catch (error) {
        if (!cancelled) setFailure(failureOf(error));
      }
    };

    void start();
    return () => {
      cancelled = true;
      if (timer !== null) clearTimeout(timer);
      stopStream(stream);
    };
  }, [active, deviceId]);

  return failure === null ? (
    <CameraPreview videoRef={videoRef} />
  ) : (
    <ScanCameraNotice message={t(failure)} />
  );
}
