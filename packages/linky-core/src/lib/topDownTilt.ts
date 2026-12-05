export const STANDARD_GRAVITY = 9.81;
// Hysteresis in degrees of the screen-top elevation: negative means the top
// edge points below the horizon. Enter well past horizontal so a jostle never
// triggers, leave close to horizontal so bringing the phone back always resets.
const TOP_DOWN_ENTER_DEG = -35;
const TOP_DOWN_EXIT_DEG = -15;

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

/** Elevation of the screen's top edge from the device-frame gravity Y component. */
export const gravityYToElevationDeg = (gravityY: number): number =>
  (Math.asin(clamp(gravityY / STANDARD_GRAVITY, -1, 1)) * 180) / Math.PI;

export const nextTopDownState = (
  wasTopDown: boolean,
  elevationDeg: number,
): boolean =>
  wasTopDown
    ? elevationDeg <= TOP_DOWN_EXIT_DEG
    : elevationDeg <= TOP_DOWN_ENTER_DEG;

/** Calls `listener` with the gravity along the screen's Y axis, in m/s², positive while the top points up; returns the unsubscribe. */
export type SubscribeGravityY = (
  listener: (gravityY: number) => void,
) => () => void;
