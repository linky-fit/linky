import { useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { useTopDownTilt } from "@linky-fit/linky-core/react/useTopDownTilt";
import { showProfileQrOnTiltAtom } from "@linky-fit/linky-core/state/shell/devicePrefs";
import { profileShareOverlayOpenAtom } from "@linky-fit/linky-core/state/shell/overlays";
import { scanIsOpenAtom } from "@linky-fit/linky-core/state/shell/scan";
import { useCurrentRoute } from "../navigation/navigate";
import { subscribeGravityY } from "../platform/motionSensors";

/** Shows the contact card while the phone is held top-down, when the setting is on and the scanner is closed. */
export function TiltShareWatcher() {
  const routeKind = useCurrentRoute()?.kind ?? "";
  const tiltEnabled = useAtomValue(showProfileQrOnTiltAtom);
  const scanIsOpen = useAtomValue(scanIsOpenAtom);
  const setOverlayOpen = useAtomSet(profileShareOverlayOpenAtom);
  useTopDownTilt({
    enabled: tiltEnabled && !scanIsOpen,
    subscribeGravityY,
    onChange: (topDown) => {
      setOverlayOpen(topDown);
      if (topDown)
        reportAppLog({
          tag: "profileShare.tiltOpened",
          summary: "Phone flipped top-down: showing the contact card",
          payload: { route: routeKind },
        });
    },
  });
  return null;
}
