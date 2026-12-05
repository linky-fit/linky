import type { Pubkey } from "@linky-fit/linkstr";
import {
  BeaconIdentitiesEvent,
  BeaconNearbyEvent,
  BeaconOpenConversationEvent,
  BeaconPermissionEvent,
  BeaconPermissionState,
  beaconIdentitiesOf,
  NativeBeaconStatus,
  noBeaconPort,
  type BeaconPort,
} from "@linky-fit/linky-core/lib/beaconPort";
import { Option, Schema } from "effect";
import { sleep } from "@linky-fit/linky-core/utils/time";
import { requireOptionalNativeModule, type NativeModule } from "expo";
import { AppState } from "react-native";

type BeaconEvent = (event: { readonly detail: string }) => void;

/** modules/beacon: the shell's beacon code, its events carrying the shell's JSON `detail`. */
declare class LinkyBeaconModule extends NativeModule<{
  "linky-beacon-permission": BeaconEvent;
  "linky-beacon-status": BeaconEvent;
  "linky-beacon-nearby": BeaconEvent;
  "linky-beacon-identities": BeaconEvent;
  "linky-beacon-open-conversation": BeaconEvent;
}> {
  getPermissionState(): string;
  requestPermissions(): void;
  setKeys(json: string): void;
  setTrade(trade: string): void;
  setIdentity(pubkeyHex: string): void;
  start(): void;
  stop(): void;
  /** Whether advertising, scanning and the GATT server ended in time, every advertising set confirmed by the stack. */
  stopConfirmed(): Promise<boolean>;
  takeStoppedByUser(): boolean;
  startIdentityScan(): void;
  stopIdentityScan(): void;
  clearStoredState(): void;
}

type EventName =
  | "linky-beacon-permission"
  | "linky-beacon-status"
  | "linky-beacon-nearby"
  | "linky-beacon-identities"
  | "linky-beacon-open-conversation";

const beaconModule =
  requireOptionalNativeModule<LinkyBeaconModule>("LinkyBeacon");

const warnCallFailed = (error: unknown): void => {
  console.warn("[linky][beacon] native call failed", error);
};

/** A failed native call is logged without its arguments, which carry keys. */
const call =
  <A extends ReadonlyArray<string>>(
    invoke: (module: LinkyBeaconModule, ...args: A) => void,
  ) =>
  (...args: A): boolean => {
    if (beaconModule === null) return false;
    try {
      invoke(beaconModule, ...args);
      return true;
    } catch (error) {
      warnCallFailed(error);
      return false;
    }
  };

const listen =
  <A, I>(eventName: EventName, schema: Schema.Codec<A, I>) =>
  (listener: (value: A) => void): (() => void) => {
    if (beaconModule === null) return () => {};
    const decode = Schema.decodeUnknownOption(Schema.fromJsonString(schema));
    const subscription = beaconModule.addListener(eventName, ({ detail }) => {
      const decoded = decode(detail);
      if (Option.isSome(decoded)) listener(decoded.value);
    });
    return () => subscription.remove();
  };

const onPermission = listen("linky-beacon-permission", BeaconPermissionEvent);
const onIdentities = listen("linky-beacon-identities", BeaconIdentitiesEvent);
const onOpenConversation = listen(
  "linky-beacon-open-conversation",
  BeaconOpenConversationEvent,
);
const onNearby = listen("linky-beacon-nearby", BeaconNearbyEvent);

/** The beacon port over modules/beacon; an app built without the module has no beacon. */
export const beaconModulePort: BeaconPort =
  beaconModule === null
    ? noBeaconPort
    : {
        permissionState: () => {
          try {
            const state = beaconModule.getPermissionState();
            return Schema.is(BeaconPermissionState)(state)
              ? state
              : "unsupported";
          } catch {
            return "unsupported";
          }
        },
        takeStoppedByUser: () => {
          try {
            return beaconModule.takeStoppedByUser();
          } catch {
            return false;
          }
        },
        requestPermissions: call((module) => module.requestPermissions()),
        setIdentity: call((module, pubkey: Pubkey) =>
          module.setIdentity(pubkey),
        ),
        setKeys: (keys) =>
          void call((module) => module.setKeys(JSON.stringify(keys)))(),
        setTrade: call((module, trade: string) => module.setTrade(trade)),
        start: call((module) => module.start()),
        stop: call((module) => module.stop()),
        startIdentityScan: call((module) => module.startIdentityScan()),
        stopIdentityScan: call((module) => module.stopIdentityScan()),
        onPermission: (listener) =>
          onPermission(({ state }) => listener(state)),
        onStatus: listen("linky-beacon-status", NativeBeaconStatus),
        onNearby: (listener) => onNearby(({ contacts }) => listener(contacts)),
        onIdentities: (listener) =>
          onIdentities(({ pubkeys }) => listener(beaconIdentitiesOf(pubkeys))),
        onOpenConversation: (listener) =>
          onOpenConversation(({ pubkey }) => listener(pubkey)),
        onForeground: (listener) => {
          const subscription = AppState.addEventListener("change", (state) => {
            if (state === "active") listener();
          });
          return () => subscription.remove();
        },
      };

// As long as the app waits on the secure store elsewhere.
const STOP_TIMEOUT_MS = 5_000;

/** Stops the beacon and waits until the radio is down; false when native did not confirm in time. */
export const stopBeaconModuleConfirmed = async (): Promise<boolean> => {
  if (beaconModule === null) return true;
  return Promise.race([
    beaconModule.stopConfirmed().then(
      (off) => off,
      (error: unknown) => {
        warnCallFailed(error);
        return false;
      },
    ),
    sleep(STOP_TIMEOUT_MS).then(() => false),
  ]);
};

/** Forgets what native stored for the beacon, at sign-out. */
export const clearBeaconModuleState = call((module) =>
  module.clearStoredState(),
);
