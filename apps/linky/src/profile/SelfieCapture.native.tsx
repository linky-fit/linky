import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { LocalizedError } from "@linky-fit/linky-core/utils/localizedError";
import { Button, Dialog, MediaFrame, Row } from "@linky-fit/ui";
import { Camera, CameraView } from "expo-camera";
import { useEffect, useRef, useState, type ComponentRef } from "react";
import { Platform, StyleSheet } from "react-native";
import { releaseStagedFile } from "../platform/pickedFiles";
import { nextStagedFileId } from "../platform/stagedFile";
import { squareAvatarDataUrl } from "../platform/stagedImage";
import { ScanCameraNotice } from "../scan/ScanCameraNotice";
import type { SelfieCaptureProps } from "./SelfieCapture";

/**
 * The front camera in a dialog, asked for only when the user opened it; a
 * capture is mirrored as its preview and cropped to the square avatar. A
 * denied camera says where to allow it.
 */
export function SelfieCapture({
  onCancel,
  onCaptured,
  onError,
}: SelfieCaptureProps) {
  const { t } = useTranslation();
  const camera = useRef<ComponentRef<typeof CameraView>>(null);
  const [state, setState] = useState<
    "asking" | "granted" | "denied" | "failed"
  >("asking");
  const [ready, setReady] = useState(false);
  const [capturing, setCapturing] = useState(false);

  useEffect(() => {
    let active = true;
    void (async () => {
      const current = await Camera.getCameraPermissionsAsync();
      const answer =
        current.granted || !current.canAskAgain
          ? current
          : await Camera.requestCameraPermissionsAsync();
      if (active) setState(answer.granted ? "granted" : "denied");
    })().catch((error: unknown) => {
      if (!active) return;
      onError(new LocalizedError("scanCameraError", error));
      onCancel();
    });
    return () => {
      active = false;
    };
  }, [onCancel, onError]);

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
    } catch (error) {
      onError(error);
    } finally {
      setCapturing(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onCancel();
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
            onMountError={() => setState("failed")}
          />
        ) : state === "denied" ? (
          <ScanCameraNotice
            denied
            message={t(
              Platform.OS === "ios"
                ? "scanPermissionDeniedIos"
                : "scanPermissionDeniedAndroid",
            )}
          />
        ) : state === "failed" ? (
          <ScanCameraNotice message={t("scanCameraError")} />
        ) : null}
      </MediaFrame>
    </Dialog>
  );
}
