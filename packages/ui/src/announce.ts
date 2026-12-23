import { useEffect } from "react";
import { AccessibilityInfo, Platform } from "react-native";

/** Speaks `text` on iOS, which has no live regions; elsewhere the caller's `aria-live` container does it. */
export function useIosAnnouncement(text: string) {
  useEffect(() => {
    if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(text);
  }, [text]);
}
