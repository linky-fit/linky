import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { Camera, CameraView } from "expo-camera";
import { useEffect, useState } from "react";
import { Platform, StyleSheet } from "react-native";
import type { ScanCameraProps } from "./scanCameraProps";
import { ScanCameraNotice } from "./ScanCameraNotice";

type CameraState = "asking" | "granted" | "denied" | "failed";

/** The back camera through expo-camera's barcode scanner, after the system's permission prompt. */
export function ScanCamera({ active, onCode }: ScanCameraProps) {
  const { t } = useTranslation();
  const [state, setState] = useState<CameraState>("asking");
  const [done, setDone] = useState(false);

  useEffect(() => {
    let active = true;
    void (async () => {
      const current = await Camera.getCameraPermissionsAsync();
      // Asked once per opening: Android keeps `canAskAgain` after one denial.
      const answer =
        current.granted || !current.canAskAgain
          ? current
          : await Camera.requestCameraPermissionsAsync();
      if (active) setState(answer.granted ? "granted" : "denied");
    })().catch(() => {
      if (active) setState("failed");
    });
    return () => {
      active = false;
    };
  }, []);

  if (state === "asking" || !active) return null;
  if (state === "denied")
    return (
      <ScanCameraNotice
        denied
        message={t(
          Platform.OS === "ios"
            ? "scanPermissionDeniedIos"
            : "scanPermissionDeniedAndroid",
        )}
      />
    );
  if (state === "failed")
    return <ScanCameraNotice message={t("scanCameraError")} />;
  return (
    <CameraView
      style={StyleSheet.absoluteFill}
      facing="back"
      barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
      // Unset once the scan has its result, so the native scanner stops reporting.
      onBarcodeScanned={
        done
          ? undefined
          : ({ data }) => {
              void onCode(data).then((finished) => {
                if (finished) setDone(true);
              });
            }
      }
      onMountError={() => setState("failed")}
    />
  );
}
