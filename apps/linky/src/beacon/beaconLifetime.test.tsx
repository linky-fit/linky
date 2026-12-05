import {
  derivePubkey,
  encodeNpub,
  encodeNsec,
  NostrSecretKey,
} from "@linky-fit/linkstr";
import { createIdFromString } from "@linky-fit/linksync";
import {
  makeBeaconStore,
  type BeaconStore,
} from "@linky-fit/linky-core/lib/beaconStore";
import {
  useBeaconController,
  useBeaconKeyTable,
  type BeaconControllerOptions,
  type BeaconKeyTableSource,
} from "@linky-fit/linky-core/react/beacon/useBeaconController";
import { memoryKv } from "@linky-fit/linky-core/testing/appRegistry";
import { fakeBeaconPort } from "@linky-fit/linky-core/testing/beaconPort";
import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { render, unmountAll } from "../../test/render";

const secretOf = (fill: number) =>
  NostrSecretKey.make(new Uint8Array(32).fill(fill));
const NSEC = encodeNsec(secretOf(1));
const contact = (fill: number) => ({
  id: createIdFromString<"Contact">(`contact-${fill}`),
  npub: encodeNpub(derivePubkey(secretOf(fill))),
  name: `Contact ${fill}`,
  archivedAtSec: null,
});
const data = vi.hoisted(() => ({ contacts: new Array<unknown>() }));

vi.mock("@linky-fit/linky-core/react/useLinksync", () => ({
  useContactRows: () => data.contacts,
  useConversationRows: () => [],
  useMessageRows: () => [],
}));
vi.mock("@linky-fit/linky-core/react/collaboration/useCashIntent", () => ({
  useCashIntent: () => ({ cashIntent: null }),
}));

const KeyTable = ({
  store,
  source,
  options,
}: {
  readonly store: BeaconStore;
  readonly source: BeaconKeyTableSource;
  readonly options: BeaconControllerOptions;
}) => {
  useBeaconKeyTable(store, source, options);
  return null;
};

const Shell = ({
  store,
  options,
}: {
  readonly store: BeaconStore;
  readonly options: BeaconControllerOptions;
}) => {
  const source = useBeaconController(store, NSEC, () => {}, options);
  return source ? (
    <KeyTable store={store} source={source} options={options} />
  ) : null;
};

const KEY_TABLE_DEBOUNCE = () =>
  act(() => new Promise((resolve) => setTimeout(resolve, 600)));

const running = {
  running: true,
  bluetoothOn: true,
  advertising: true,
  error: null,
};

/** A signed-in shell with the beacon switched on, its service started. */
const startedShell = async (options: BeaconControllerOptions) => {
  data.contacts = [contact(2)];
  const native = fakeBeaconPort();
  const store = makeBeaconStore(native.port, memoryKv().kv);
  store.setBeaconEnabled(true);
  await render(<Shell store={store} options={options} />);
  await KEY_TABLE_DEBOUNCE();
  expect(native.calls.map(([name]) => name)).toEqual([
    "setIdentity",
    "setKeys",
    "setTrade",
    "start",
  ]);
  act(() => native.emit.status(running));
  native.calls.length = 0;
  return { native, store };
};

describe("the beacon when the shell's tree unmounts", () => {
  it("stops, as the Vite app expects, without the opt-in", async () => {
    const { native } = await startedShell({});
    await unmountAll();
    expect(native.calls).toEqual([["stop"]]);
  });

  it("keeps running with the opt-in, as a phone app's tree goes with its activity", async () => {
    const { native, store } = await startedShell({
      keepRunningOnUnmount: true,
    });
    await unmountAll();
    expect(native.calls).toEqual([]);
    expect(store.getBeaconSnapshot().status.running).toBe(true);
  });

  it("reattaches to the running service and pushes only what changed meanwhile", async () => {
    const options = { keepRunningOnUnmount: true };
    const { native, store } = await startedShell(options);
    await unmountAll();

    data.contacts = [contact(2), contact(3)];
    await render(<Shell store={store} options={options} />);
    await KEY_TABLE_DEBOUNCE();

    expect(native.calls.map(([name]) => name)).toEqual(["setKeys"]);
    expect(store.getBeaconSnapshot()).toMatchObject({
      enabled: true,
      keyCount: 2,
      status: running,
    });
  });
});
