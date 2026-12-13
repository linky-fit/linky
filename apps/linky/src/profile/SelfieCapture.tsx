import { useTranslation } from "@linky-fit/linky-core/react/misc";
import * as UI from "@linky-fit/ui";
import * as R from "react";
import { AVATAR_SIZE_PX } from "../platform/platformShared";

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
  const videoRef = R.useRef<HTMLVideoElement | null>(null);
  const streamRef = R.useRef<MediaStream | null>(null);
  const [isReady, setIsReady] = R.useState(false);
  R.useEffect(() => {
    let cancelled = false;
    void (async () => {
      const media = navigator.mediaDevices;
      if (!media?.getUserMedia) {
        onError(new Error(t("scanCameraError")));
        return onCancel();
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
    const v = videoRef.current;
    if (!v || !isReady) return;
    const s = Math.min(v.videoWidth, v.videoHeight);
    if (!s) return;
    const c = document.createElement("canvas");
    c.width = c.height = AVATAR_SIZE_PX;
    const ctx = c.getContext("2d");
    if (!ctx) return onError(new Error("Canvas not available"));
    ctx.translate(AVATAR_SIZE_PX, 0);
    ctx.scale(-1, 1);
    const sx = (v.videoWidth - s) / 2;
    const sy = (v.videoHeight - s) / 2;
    ctx.drawImage(v, sx, sy, s, s, 0, 0, AVATAR_SIZE_PX, AVATAR_SIZE_PX);
    onCaptured(c.toDataURL("image/jpeg", 0.85));
  };
  return (
    <UI.Dialog
      open
      onOpenChange={(o) => !o && onCancel()}
      title={t("onboardingTakePhoto")}
      actions={
        <UI.Row gap="$sm">
          <UI.Button flex={1} disabled={!isReady} onPress={capture}>
            {t("onboardingCapturePhoto")}
          </UI.Button>
          <UI.Button flex={1} variant="secondary" onPress={onCancel}>
            {t("cancel")}
          </UI.Button>
        </UI.Row>
      }
    >
      <UI.MediaFrame accessibilityLabel={t("onboardingTakePhoto")}>
        <UI.CameraPreview videoRef={videoRef} mirrored />
      </UI.MediaFrame>
    </UI.Dialog>
  );
}
