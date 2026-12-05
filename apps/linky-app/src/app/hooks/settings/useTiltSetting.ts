import { useTiltSetting as useTiltSettingWith } from "@linky-fit/linky-core/react/settings/useTiltSetting";
import { requestDeviceMotionPermission } from "../../../platform/deviceMotion";

export const useTiltSetting = () =>
  useTiltSettingWith(requestDeviceMotionPermission);
