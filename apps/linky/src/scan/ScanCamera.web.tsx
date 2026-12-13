import type { I18nKey } from "@linky-fit/linky-core/i18n/index";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { CameraPreview, Icon, Stack, Text } from "@linky-fit/ui";
import { useEffect, useRef, useState } from "react";
import {
  buildQrCameraConstraintCandidates,
  configureQrCameraTrack,
} from "../platform/qrCamera.web";
import { createQrDecoder } from "./pickScanImage.web";
import type { ScanCameraProps } from "./useScanner";

const stopStream = (s: MediaStream | null) => {
  for (const t of s?.getTracks() ?? []) t.stop();
};
const errName = (e: unknown): string =>
  typeof e === "object" && e !== null
    ? String(Reflect.get(e, "name") ?? "")
    : "";
const failureOf = (e: unknown): I18nKey =>
  errName(e) === "NotAllowedError" ||
  /permission|denied/i.test(e instanceof Error ? e.message : String(e ?? ""))
    ? "scanPermissionDenied"
    : "scanCameraError";

const openCamera = async (
  media: MediaDevices,
  deviceId: string | null,
): Promise<MediaStream> => {
  let lastError: unknown = null;
  for (const c of buildQrCameraConstraintCandidates(deviceId)) {
    try {
      return await media.getUserMedia(c.constraints);
    } catch (e) {
      lastError = e;
      if (errName(e) === "NotAllowedError") throw e;
    }
  }
  throw lastError ?? new Error("No camera matched the constraints");
};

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
      if (!media?.getUserMedia) return setFailure("scanCameraError");
      if (!globalThis.isSecureContext) return setFailure("scanRequiresHttps");
      try {
        stream = await openCamera(media, deviceId);
        if (cancelled) return stopStream(stream);
        const track = stream.getVideoTracks()[0];
        const details = track ? await configureQrCameraTrack(track) : {};
        const devices = await media.enumerateDevices().catch(() => []);
        if (cancelled) return stopStream(stream);
        const current = Reflect.get(details, "deviceId");
        onCamerasRef.current({
          ids: devices
            .filter((d) => d.kind === "videoinput")
            .map((d) => d.deviceId),
          current: typeof current === "string" ? current : null,
        });
        const video = videoRef.current;
        if (video === null) return stopStream(stream);
        video.srcObject = stream;
        await video.play().catch(() => undefined);
        const decode = await createQrDecoder(640);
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
          if (!cancelled) timer = setTimeout(() => void tick(), 200);
        };
        void tick();
      } catch (e) {
        if (!cancelled) setFailure(failureOf(e));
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
    <Stack
      flex={1}
      justifyContent="center"
      alignItems="center"
      gap="$sm"
      padding="$xl"
      role="alert"
      testID="scan-camera-notice"
    >
      <Icon name="Camera" size="lg" color="$colorMuted" />
      <Text textAlign="center" color="$colorMuted">
        {t(failure)}
      </Text>
    </Stack>
  );
}
