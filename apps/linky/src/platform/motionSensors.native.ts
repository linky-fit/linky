import {
  STANDARD_GRAVITY,
  type SubscribeGravityY,
} from "@linky-fit/linky-core/lib/topDownTilt";
import { Accelerometer } from "expo-sensors";
import { Platform } from "react-native";
import { useAppActive } from "../shell/useAppActive";

const UPDATE_INTERVAL_MS = 100;
// iOS reports -1 g on the Y axis while the phone stands upright; Android and the web +1 g.
const UPRIGHT_SIGN = Platform.OS === "ios" ? -1 : 1;

/** The accelerometer's gravity along the screen's Y axis, in m/s² as the web reports it. */
export const subscribeGravityY: SubscribeGravityY = (listener) => {
  Accelerometer.setUpdateInterval(UPDATE_INTERVAL_MS);
  const subscription = Accelerometer.addListener(({ y }) =>
    listener(UPRIGHT_SIGN * y * STANDARD_GRAVITY),
  );
  return () => subscription.remove();
};

/** The accelerometer needs no permission on either platform. */
export const requestDeviceMotionPermission = (): Promise<boolean> =>
  Promise.resolve(true);

export const supportsDeviceMotion = (): boolean => true;

/** The accelerometer runs only while the app is in the foreground; iOS keeps it running in the background otherwise. */
export const useMotionSensorsAllowed = useAppActive;
