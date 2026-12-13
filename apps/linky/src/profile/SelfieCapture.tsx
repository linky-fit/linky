import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { Button, CameraPreview, Dialog, MediaFrame, Row } from "@linky-fit/ui";
import { useEffect, useRef, useState } from "react";
import { AVATAR_SIZE_PX } from "../platform/avatarCrop";

export interface SelfieCaptureProps {
  readonly onCancel: () => void;
  readonly onCaptured: (dataUrl: string) => void;
  readonly onError: (error: unknown) => void;
}

const stopStream = (s: MediaStream | null) => {
  s?.getTracks().forEach((t) => t.stop());
};

export function SelfieCapture({
  onCancel,
  onCaptured,
  onError,
}: SelfieCaptureProps) {
  const { t } = useTranslation();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [isReady, setIsReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const media = navigator.mediaDevices;
      if (!media?.getUserMedia) {
        onError(new Error(t("scanCameraError")));
        onCancel();
        return;
      }
      try {
        const stream = await media.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: "user" } },
        });
        if (cancelled) return stopStream(stream);
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        setIsReady(true);
      } catch (e) {
        if (!cancelled) {
          onError(e);
          onCancel();
        }
      }
    })();
    return () => {
      cancelled = true;
      stopStream(streamRef.current);
      streamRef.current = null;
    };
  }, [onCancel, onError, t]);

  const capture = () => {
    const video = videoRef.current;
    if (!video || !isReady) return;
    const side = Math.min(video.videoWidth, video.videoHeight);
    if (!side) return;
    const canvas = document.createElement("canvas");
    canvas.width = AVATAR_SIZE_PX;
    canvas.height = AVATAR_SIZE_PX;
    const ctx = canvas.getContext("2d");
    if (!ctx) return onError(new Error("Canvas not available"));
    ctx.translate(AVATAR_SIZE_PX, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(
      video,
      (video.videoWidth - side) / 2,
      (video.videoHeight - side) / 2,
      side,
      side,
      0,
      0,
      AVATAR_SIZE_PX,
      AVATAR_SIZE_PX,
    );
    onCaptured(canvas.toDataURL("image/jpeg", 0.85));
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) onCancel();
      }}
      title={t("onboardingTakePhoto")}
      actions={
        <Row gap="$sm">
          <Button flex={1} disabled={!isReady} onPress={capture}>
            {t("onboardingCapturePhoto")}
          </Button>
          <Button flex={1} variant="secondary" onPress={onCancel}>
            {t("cancel")}
          </Button>
        </Row>
      }
    >
      <MediaFrame accessibilityLabel={t("onboardingTakePhoto")}>
        <CameraPreview videoRef={videoRef} mirrored />
      </MediaFrame>
    </Dialog>
  );
}
