import type { Pubkey } from "@linky-fit/linkstr";
import type {
  BeaconPermissionState,
  BeaconPort,
  NativeBeaconKey,
  NativeBeaconSighting,
  NativeBeaconStatus,
} from "../lib/beaconPort";

type CallArgument = string | ReadonlyArray<NativeBeaconKey>;
type Call = readonly [string, ...ReadonlyArray<CallArgument>];

const listenerSet = <A>() => {
  const listeners = new Set<(value: A) => void>();
  return {
    emit: (value: A) => {
      for (const listener of listeners) listener(value);
    },
    on: (listener: (value: A) => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
};

/** A beacon port that records the store's calls and lets the test play native's events. */
export const fakeBeaconPort = (
  native: {
    permission: BeaconPermissionState;
    stoppedByUser: boolean;
    canRequest: boolean;
  } = { permission: "granted", stoppedByUser: false, canRequest: true },
) => {
  const calls: Call[] = [];
  const permission = listenerSet<BeaconPermissionState>();
  const status = listenerSet<NativeBeaconStatus>();
  const nearby = listenerSet<ReadonlyArray<NativeBeaconSighting>>();
  const identities = listenerSet<ReadonlyArray<Pubkey>>();
  const openConversation = listenerSet<Pubkey>();
  const foreground = listenerSet<void>();
  const record =
    (name: string) =>
    (...args: ReadonlyArray<CallArgument>) =>
      void calls.push([name, ...args]);
  const port: BeaconPort = {
    permissionState: () => native.permission,
    takeStoppedByUser: () => {
      const stopped = native.stoppedByUser;
      native.stoppedByUser = false;
      return stopped;
    },
    requestPermissions: () => {
      calls.push(["requestPermissions"]);
      return native.canRequest;
    },
    setIdentity: record("setIdentity"),
    setKeys: record("setKeys"),
    setTrade: record("setTrade"),
    start: record("start"),
    stop: record("stop"),
    startIdentityScan: record("startIdentityScan"),
    stopIdentityScan: record("stopIdentityScan"),
    onPermission: permission.on,
    onStatus: status.on,
    onNearby: nearby.on,
    onIdentities: identities.on,
    onOpenConversation: openConversation.on,
    onForeground: foreground.on,
  };
  return {
    port,
    native,
    calls,
    emit: {
      permission: permission.emit,
      status: status.emit,
      nearby: nearby.emit,
      identities: identities.emit,
      openConversation: openConversation.emit,
      foreground: () => foreground.emit(),
    },
  };
};
