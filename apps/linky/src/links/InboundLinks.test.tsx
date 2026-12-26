import { encodeNpub, encodeNsec } from "@linky-fit/linkstr";
import { AtomRegistry } from "@linky-fit/linkstr-react";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { createId, makeContactsRepository } from "@linky-fit/linksync";
import { markLaneMigrationDoneLocally } from "@linky-fit/linky-core/lib/laneToShardMigration";
import type { KeyValuePort } from "@linky-fit/linky-core/platform/ports";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { sessionAtom } from "@linky-fit/linky-core/state/session/session";
import { linkyStoreAtom } from "@linky-fit/linky-core/state/session/store";
import { scanCommandsAtom } from "@linky-fit/linky-core/state/shell/scan";
import {
  memoryKv,
  signedInSession,
  testPlatformPorts,
} from "@linky-fit/linky-core/testing/appRegistry";
import { makeReturningLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import { Effect } from "effect";
import { AsyncResult } from "effect/reactivity";
import { router } from "expo-router";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { testTokenText } from "../../test/cashuToken";
import { render } from "../../test/render";
import { InboundLinks } from "./InboundLinks";
import { INVOICE_LINK_WAIT_MS, inboundLinks } from "./pendingLinks";

vi.mock("./systemLinks", () => ({ listenForSystemLinks: () => () => {} }));
vi.mock("../wallet/useLinkshuCommands", () => ({
  useLinkshuCommands: () => ({}),
}));

const me = makeIdentity();
const alice = encodeNpub(makeIdentity().pubkey);

beforeEach(() => {
  vi.useFakeTimers();
  inboundLinks.reset();
  vi.mocked(router.push).mockClear();
  handleScannedText.mockClear();
});
afterEach(() => vi.useRealTimers());

const advance = (ms: number) =>
  act(() => vi.advanceTimersByTimeAsync(ms).then(() => {}));

const offerLink = () =>
  inboundLinks.offer({
    link: { _tag: "SharedProfile", npub: alice },
    source: "fragment",
  });

const handleScannedText = vi.fn(() => Promise.resolve());
const scanCommands = {
  openScan: () => {},
  openReceiveScan: () => {},
  openWalletScan: () => {},
  closeScan: () => {},
  cycleScanCamera: () => {},
  onPickScanImage: () => {},
  pasteScanValue: () => Promise.resolve(),
  handleScannedText,
};

const openApp = async (
  completenessDelayMs = 0,
  prepareDevice: (kv: KeyValuePort, ownerId: string) => void = () => {},
) => {
  const device = makeReturningLinkyStore();
  const { subscribeComplete } = device.store;
  const store: typeof device.store = {
    ...device.store,
    subscribeComplete: (scope, listener) =>
      subscribeComplete(scope, () =>
        completenessDelayMs === 0
          ? listener()
          : void setTimeout(listener, completenessDelayMs),
      ),
  };
  const { kv } = memoryKv();
  prepareDevice(kv, store.appOwner.id);
  const registry = AtomRegistry.make({
    initialValues: [
      [platformAtom, testPlatformPorts({ kv })],
      [scanCommandsAtom, { read: () => scanCommands }],
      [sessionAtom, signedInSession({ nsec: encodeNsec(me.secretKey) })],
      [linkyStoreAtom, AsyncResult.success(store)],
    ],
  });
  await render(<InboundLinks />, registry);
  const id = createId<"Contact">();
  return {
    ...device,
    saved: () =>
      Effect.runSync(makeContactsRepository(device.store).all).map(
        (contact) => contact.id,
      ),
    id,
    /** Alice's contact arrives with the retired shard. */
    receiveAlice: () =>
      Effect.runSync(
        device.db.mutate([
          {
            kind: "upsert",
            table: "contact",
            owner: device.retired,
            row: { id, npub: alice, name: "Alice" },
          },
        ]),
      ),
  };
};

const openProfileLink = async () => {
  const device = await openApp();
  await act(async () => offerLink());
  return device;
};

it("finds a contact a retired shard brings instead of saving it twice", async () => {
  const device = await openProfileLink();
  await act(async () => device.hydrate());
  await advance(5_000);
  expect(device.saved()).toEqual([]);
  await act(async () => {
    device.receiveAlice();
    device.syncRetired();
  });
  await advance(1_000);
  expect(device.saved()).toEqual([device.id]);
  expect(router.push).toHaveBeenCalledOnce();
});

it("saves a peer no shard holds once every shard synced", async () => {
  const device = await openProfileLink();
  await act(async () => device.hydrate());
  await act(async () => device.syncRetired());
  await advance(1_000);
  expect(device.saved()).toHaveLength(1);
  expect(router.push).toHaveBeenCalledOnce();
});

it("does not save a peer twice when a new shard appears just before the link arrives", async () => {
  const device = await openApp(200);
  await act(async () => {
    device.hydrate();
    device.syncRetired();
  });
  await advance(300);
  await act(async () => {
    Effect.runSync(device.store.rotate("contacts"));
    offerLink();
  });
  await advance(1_000);
  expect(device.saved()).toEqual([]);
  await act(async () => {
    device.receiveAlice();
    device.syncRetired();
  });
  await advance(1_000);
  expect(device.saved()).toEqual([device.id]);
  expect(router.push).toHaveBeenCalledOnce();
});

const offerInvoice = () =>
  act(async () =>
    inboundLinks.offer({
      link: {
        _tag: "Destination",
        destination: { route: "lnInvoicePay", invoice: "lnbc1test" },
      },
      source: "fragment",
    }),
  );

const offerToken = () =>
  act(async () =>
    inboundLinks.offer({
      link: { _tag: "Text", text: `cashu:${testTokenText}` },
      source: "fragment",
    }),
  );

it.each([
  ["the app opens with it", 0],
  ["the app has long been open", 60_000],
])(
  "opens an invoice link without a relay's answer 3 s after its tap when %s",
  async (_, openForMs) => {
    await openApp(0, markLaneMigrationDoneLocally);
    await advance(openForMs);
    await offerInvoice();
    await advance(INVOICE_LINK_WAIT_MS - 1);
    expect(router.push).not.toHaveBeenCalled();
    await advance(1);
    expect(router.push).toHaveBeenCalledOnce();
  },
);

it("gives an invoice link that replaces a waiting one its own 3 s", async () => {
  await openApp(0, markLaneMigrationDoneLocally);
  await offerInvoice();
  await advance(INVOICE_LINK_WAIT_MS - 1);
  await offerInvoice();
  await advance(INVOICE_LINK_WAIT_MS - 1);
  expect(router.push).not.toHaveBeenCalled();
  await advance(1);
  expect(router.push).toHaveBeenCalledOnce();
});

const restored = (kv: KeyValuePort, ownerId: string) => {
  markLaneMigrationDoneLocally(kv);
  kv.setItem(`linky.shards.awaitingFirstHydration.${ownerId}`, "restore");
};
const unmigrated = () => {};

it.each([
  ["a token link on any device", offerToken, markLaneMigrationDoneLocally],
  ["a token link on a restored device", offerToken, restored],
  ["a token link on an unmigrated device", offerToken, unmigrated],
  ["an invoice link on a restored device", offerInvoice, restored],
  ["an invoice link on an unmigrated device", offerInvoice, unmigrated],
])("holds %s until it hydrated", async (_, offer, prepareDevice) => {
  const device = await openApp(0, prepareDevice);
  await offer();
  const opened = () =>
    handleScannedText.mock.calls.length +
    vi.mocked(router.push).mock.calls.length;
  await advance(600_000);
  expect(opened()).toBe(0);
  await act(async () => device.hydrate());
  await advance(0);
  expect(opened()).toBe(1);
});
