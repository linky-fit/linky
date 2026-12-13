import { useAtom } from "@linky-fit/linkstr-react";
import { reportAppLog } from "../../inspector/appLog";
import * as dp from "../../state/shell/devicePrefs";
import { useRegistry } from "../helpers";

export const useTiltSetting = (ask: () => Promise<boolean>) => {
  const reg = useRegistry();
  const [on, setOn] = useAtom(dp.showProfileQrOnTiltAtom);
  const toggleShowProfileQrOnTilt = async () => {
    if (reg.get(dp.motionPermissionPendingAtom)) return;
    reg.set(dp.motionPermissionPendingAtom, true);
    const next = on ? false : await ask();
    setOn(next);
    reg.set(dp.motionPermissionPendingAtom, false);
    const summary = `Tilt to show profile ${next ? "enabled" : "disabled"}`;
    const payload = { enabled: next, permissionGranted: on ? null : next };
    reportAppLog({ tag: "profileShare.tiltSettingChanged", summary, payload });
  };
  return { showProfileQrOnTiltEnabled: on, toggleShowProfileQrOnTilt };
};
