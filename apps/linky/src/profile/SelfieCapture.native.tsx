import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  Button,
  Dialog,
  Icon,
  MediaFrame,
  Row,
  Stack,
  Text,
} from "@linky-fit/ui";
import { Camera, CameraView } from "expo-camera";
import { useEffect, useRef, useState, type ComponentRef } from "react";
import { Platform, StyleSheet } from "react-native";
import { releaseStagedFile } from "../platform/pickedFiles";
import { nextStagedFileId } from "../platform/stagedFile";
import { squareAvatarDataUrl } from "../platform/stagedImage";
import type { SelfieCaptureProps } from "./SelfieCapture";

export function SelfieCapture({
  onCancel,
  onCaptured,
  onError,
}: SelfieCaptureProps) {
  const { t } = useTranslation();
  const camera = useRef<ComponentRef<typeof CameraView>>(null);
  const [state, setState] = useState<"asking" | "granted" | "denied">("asking");
  const [ready, setReady] = useState(false);
  const [capturing, setCapturing] = useState(false);

  useEffect(() => {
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
      const photo = await camera.current.takePictureAsync({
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
        previewUri: photo.uri,
        blob: null,
        uri: photo.uri,
      };
      try {
        onCaptured(
          await squareAvatarDataUrl(file, {
            width: photo.width,
            height: photo.height,
          }),
        );
      } finally {
        releaseStagedFile(file);
      }
    } catch (e) {
      onError(e);
    } finally {
      setCapturing(false);
    }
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
          <Button
            flex={1}
            disabled={!ready}
            loading={capturing}
            onPress={() => void capture()}
          >
            {t("onboardingCapturePhoto")}
          </Button>
          <Button flex={1} variant="secondary" onPress={onCancel}>
            {t("cancel")}
          </Button>
        </Row>
      }
    >
      <MediaFrame accessibilityLabel={t("onboardingTakePhoto")}>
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
              {t(
                Platform.OS === "ios"
                  ? "scanPermissionDeniedIos"
                  : "scanPermissionDeniedAndroid",
              )}
            </Text>
          </Stack>
        ) : null}
      </MediaFrame>
    </Dialog>
  );
}
