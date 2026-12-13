import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { Icon, Stack, Text } from "@linky-fit/ui";
import { Camera, CameraView } from "expo-camera";
import { useEffect, useState } from "react";
import { Platform, StyleSheet } from "react-native";
import type { ScanCameraProps } from "./useScanner";

export function ScanCamera({ active, onCode }: ScanCameraProps) {
  const { t } = useTranslation();
  const [state, setState] = useState<
    "asking" | "granted" | "denied" | "failed"
  >("asking");
  const [done, setDone] = useState(false);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const cur = await Camera.getCameraPermissionsAsync();
      const ans =
        cur.granted || !cur.canAskAgain
          ? cur
          : await Camera.requestCameraPermissionsAsync();
      if (alive) setState(ans.granted ? "granted" : "denied");
    })().catch(() => {
      if (alive) setState("failed");
    });
    return () => {
      alive = false;
    };
  }, []);

  if (state === "asking" || !active) return null;
  if (state !== "granted")
    return (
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
            state === "failed"
              ? "scanCameraError"
              : Platform.OS === "ios"
                ? "scanPermissionDeniedIos"
                : "scanPermissionDeniedAndroid",
          )}
        </Text>
      </Stack>
    );
  return (
    <CameraView
      style={StyleSheet.absoluteFill}
      facing="back"
      barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
      onBarcodeScanned={
        done
          ? undefined
          : ({ data }) =>
              void onCode(data).then((ok) => {
                if (ok) setDone(true);
              })
      }
      onMountError={() => setState("failed")}
    />
  );
}
