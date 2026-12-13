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
import { makeBeaconStore } from "@linky-fit/linky-core/lib/beaconStore";
import { sleep } from "@linky-fit/linky-core/utils/time";
import { Option, Schema } from "effect";
import { requireOptionalNativeModule, type NativeModule } from "expo";
import { AppState } from "react-native";
import { withE2eBeaconFeed } from "../e2e/beaconFeed";
import { listenForE2eBeaconLinks } from "../e2e/beaconLinks.native";
import { appConfig } from "../platform/config";
import { deviceKv } from "../platform/deviceStorage.native";

type BeaconEvent = (event: { readonly detail: string }) => void;
type EventName =
  | "linky-beacon-permission"
  | "linky-beacon-status"
  | "linky-beacon-nearby"
  | "linky-beacon-identities"
  | "linky-beacon-open-conversation";

declare class LinkyBeaconModule extends NativeModule<
  Record<EventName, BeaconEvent>
> {
  getPermissionState(): string;
  requestPermissions(): void;
  setKeys(json: string): void;
  setTrade(trade: string): void;
  setIdentity(pubkeyHex: string): void;
  start(): void;
  stop(): void;
  stopConfirmed(): Promise<void>;
  takeStoppedByUser(): boolean;
  startIdentityScan(): void;
  stopIdentityScan(): void;
  clearStoredState(): void;
}

const mod = requireOptionalNativeModule<LinkyBeaconModule>("LinkyBeacon");
const warn = (e: unknown): void =>
  console.warn("[linky][beacon] native call failed", e);
const call =
  <A extends ReadonlyArray<string>>(
    fn: (m: LinkyBeaconModule, ...args: A) => void,
  ) =>
  (...args: A): boolean => {
    if (mod === null) return false;
    try {
      fn(mod, ...args);
      return true;
    } catch (e) {
      warn(e);
      return false;
    }
  };

const listen =
  <A, I>(name: EventName, schema: Schema.Codec<A, I>) =>
  (cb: (v: A) => void): (() => void) => {
    if (mod === null) return () => {};
    const decode = Schema.decodeUnknownOption(Schema.fromJsonString(schema));
    const sub = mod.addListener(name, ({ detail }) => {
      const d = decode(detail);
      if (Option.isSome(d)) cb(d.value);
    });
    return () => sub.remove();
  };

const onPerm = listen("linky-beacon-permission", BeaconPermissionEvent);
const onIds = listen("linky-beacon-identities", BeaconIdentitiesEvent);
const onOpen = listen(
  "linky-beacon-open-conversation",
  BeaconOpenConversationEvent,
);
const onNearby = listen("linky-beacon-nearby", BeaconNearbyEvent);

const modulePort: BeaconPort =
  mod === null
    ? noBeaconPort
    : {
        permissionState: () => {
          try {
            const s = mod.getPermissionState();
            return Schema.is(BeaconPermissionState)(s) ? s : "unsupported";
          } catch {
            return "unsupported";
          }
        },
        takeStoppedByUser: () => {
          try {
            return mod.takeStoppedByUser();
          } catch {
            return false;
          }
        },
        requestPermissions: call((m) => m.requestPermissions()),
        setIdentity: call((m, pk: Pubkey) => m.setIdentity(pk)),
        setKeys: (keys) => void call((m) => m.setKeys(JSON.stringify(keys)))(),
        setTrade: call((m, trade: string) => m.setTrade(trade)),
        start: call((m) => m.start()),
        stop: call((m) => m.stop()),
        startIdentityScan: call((m) => m.startIdentityScan()),
        stopIdentityScan: call((m) => m.stopIdentityScan()),
        onPermission: (cb) => onPerm(({ state }) => cb(state)),
        onStatus: listen("linky-beacon-status", NativeBeaconStatus),
        onNearby: (cb) => onNearby(({ contacts }) => cb(contacts)),
        onIdentities: (cb) =>
          onIds(({ pubkeys }) => cb(beaconIdentitiesOf(pubkeys))),
        onOpenConversation: (cb) => onOpen(({ pubkey }) => cb(pubkey)),
        onForeground: (cb) => {
          const sub = AppState.addEventListener("change", (s) => {
            if (s === "active") cb();
          });
          return () => sub.remove();
        },
      };

if (appConfig.isE2e) listenForE2eBeaconLinks();
const beaconPort = appConfig.isE2e ? withE2eBeaconFeed(modulePort) : modulePort;

export const beaconStore = makeBeaconStore(beaconPort, deviceKv);
export const stopNativeBeacon = (): void => beaconPort.stop();
export const stopNativeBeaconConfirmed = async (): Promise<boolean> => {
  if (mod === null) return true;
  return Promise.race([
    mod.stopConfirmed().then(
      () => true,
      (e: unknown) => {
        warn(e);
        return false;
      },
    ),
    sleep(5_000).then(() => false),
  ]);
};
export const clearBeaconDeviceState = (): void =>
  void call((m) => m.clearStoredState())();
