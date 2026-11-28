import { Atom } from "effect/reactivity";

/** The cameras the open scanner can switch between. */
export const scanCameraDevicesAtom = Atom.keepAlive(
  Atom.make<readonly MediaDeviceInfo[]>([]),
);

const makeVideoRef = (): { current: HTMLVideoElement | null } => ({
  current: null,
});

/** The scanner's preview element, rendered by the scan sheet and read by the camera loop. */
export const scanVideoRefAtom = Atom.keepAlive(Atom.readable(makeVideoRef));
