import { useTranslation } from "@linky-fit/linky-core/react/misc";
import * as UI from "@linky-fit/ui";
import { Camera, CameraView } from "expo-camera";
import * as R from "react";
import { Platform, StyleSheet } from "react-native";
import * as NF from "../platform/files.native";
import { nextStagedFileId } from "../platform/platformShared";
import type { SelfieCaptureProps } from "./SelfieCapture";

export function SelfieCapture({
  onCancel,
  onCaptured,
  onError,
}: SelfieCaptureProps) {
  const { t } = useTranslation();
  const camera = R.useRef<R.ComponentRef<typeof CameraView>>(null);
  const [state, setState] = R.useState<"asking" | "granted" | "denied">(
    "asking",
  );
  const [ready, setReady] = R.useState(false);
  const [capturing, setCapturing] = R.useState(false);
  R.useEffect(() => {
    let active = true;
    void (async () => {
      const cur = await Camera.getCameraPermissionsAsync();
      const ans =
        cur.granted || !cur.canAskAgain
          ? cur
          : await Camera.requestCameraPermissionsAsync();
      if (active) setState(ans.granted ? "granted" : "denied");
    })().catch((e: unknown) => {
      if (active) onError(e);
    });
    return () => {
      active = false;
    };
  }, [onError]);
  const capture = async () => {
    if (!ready || capturing || camera.current === null) return;
    setCapturing(true);
    try {
      const p = await camera.current.takePictureAsync({
        quality: 1,
        exif: false,
        shutterSound: false,
      });
      const file = {
        id: nextStagedFileId(),
        name: "selfie.jpg",
        type: "image/jpeg",
        size: 0,
        arrayBuffer: async () => new ArrayBuffer(0),
        previewUri: p.uri,
        blob: null,
        uri: p.uri,
      };
      try {
        onCaptured(await NF.squareAvatarDataUrl(file, p));
      } finally {
        NF.releaseStagedFile(file);
      }
    } catch (e) {
      onError(e);
    } finally {
      setCapturing(false);
    }
  };
  const deniedKey =
    Platform.OS === "ios"
      ? "scanPermissionDeniedIos"
      : "scanPermissionDeniedAndroid";
  return (
    <UI.Dialog
      open
      onOpenChange={(o) => !o && onCancel()}
      title={t("onboardingTakePhoto")}
      actions={
        <UI.Row gap="$sm">
          <UI.Button
            flex={1}
            disabled={!ready}
            loading={capturing}
            onPress={() => void capture()}
          >
            {t("onboardingCapturePhoto")}
          </UI.Button>
          <UI.Button flex={1} variant="secondary" onPress={onCancel}>
            {t("cancel")}
          </UI.Button>
        </UI.Row>
      }
    >
      <UI.MediaFrame accessibilityLabel={t("onboardingTakePhoto")}>
        {state === "granted" ? (
          <CameraView
            ref={camera}
            style={StyleSheet.absoluteFill}
            facing="front"
            mirror
            onCameraReady={() => setReady(true)}
            onMountError={() => setState("denied")}
          />
        ) : state === "denied" ? (
          <UI.Stack
            flex={1}
            justifyContent="center"
            alignItems="center"
            gap="$sm"
            padding="$xl"
            role="alert"
            testID="scan-camera-notice"
          >
            <UI.Icon name="Camera" size="lg" color="$colorMuted" />
            <UI.Text textAlign="center" color="$colorMuted">
              {t(deniedKey)}
            </UI.Text>
          </UI.Stack>
        ) : null}
      </UI.MediaFrame>
    </UI.Dialog>
  );
}
