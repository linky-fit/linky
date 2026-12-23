import { encodeNpub, encodeNsec } from "@linky-fit/linkstr";
import { AtomRegistry } from "@linky-fit/linkstr-react";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { createId, makeContactsRepository } from "@linky-fit/linksync";
import { SYNC_WAIT_NOTICE_MS } from "@linky-fit/linky-core/react/useLinksync";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { sessionAtom } from "@linky-fit/linky-core/state/session/session";
import { linkyStoreAtom } from "@linky-fit/linky-core/state/session/store";
import { toastsAtom } from "@linky-fit/linky-core/state/shell/toasts";
import {
  signedInSession,
  testPlatformPorts,
} from "@linky-fit/linky-core/testing/appRegistry";
import { makeReturningLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import { Effect } from "effect";
import { AsyncResult } from "effect/reactivity";
import { router } from "expo-router";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { InboundLinks } from "./InboundLinks";
import { inboundLinks } from "./pendingLinks";

vi.mock("./systemLinks", () => ({ listenForSystemLinks: () => () => {} }));

const me = makeIdentity();
const alice = encodeNpub(makeIdentity().pubkey);
const other = encodeNpub(makeIdentity().pubkey);

beforeEach(() => {
  vi.useFakeTimers();
  inboundLinks.reset();
  vi.mocked(router.push).mockClear();
});
afterEach(() => vi.useRealTimers());

const advance = (ms: number) =>
  act(() => vi.advanceTimersByTimeAsync(ms).then(() => {}));

const offerLink = () =>
  inboundLinks.offer({
    link: { _tag: "SharedProfile", npub: alice },
    source: "fragment",
  });

const openApp = async (completenessDelayMs = 0) => {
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
  const registry = AtomRegistry.make({
    initialValues: [
      [platformAtom, testPlatformPorts()],
      [sessionAtom, signedInSession({ nsec: encodeNsec(me.secretKey) })],
      [linkyStoreAtom, AsyncResult.success(store)],
    ],
  });
  await render(<InboundLinks />, registry);
  const id = createId<"Contact">();
  return {
    ...device,
    registry,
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

it("opens a contact the device already has without waiting for retired shards", async () => {
  const device = await openProfileLink();
  await act(async () => {
    device.receiveAlice();
    device.hydrate();
  });
  await advance(1_000);
  expect(device.saved()).toEqual([device.id]);
  expect(router.push).toHaveBeenCalledOnce();
});

it("keeps waiting when the known contact's npub changes before the link opens", async () => {
  const device = await openApp();
  await act(async () => {
    device.receiveAlice();
    device.hydrate();
  });
  await advance(0);
  await act(async () => {
    offerLink();
    expect(inboundLinks.waiting()).toBe(false);
    Effect.runSync(
      device.db.mutate([
        {
          kind: "update",
          table: "contact",
          owner: device.retired,
          row: { id: device.id, npub: other },
        },
      ]),
    );
  });
  await advance(SYNC_WAIT_NOTICE_MS + 1_000);
  expect(device.saved()).toEqual([device.id]);
  expect(device.registry.get(toastsAtom)).toHaveLength(1);
  await act(async () => device.syncRetired());
  await advance(1_000);
  expect(device.saved()).toHaveLength(2);
  expect(router.push).toHaveBeenCalledOnce();
});

it("tells the user when a link waits long for the contacts", async () => {
  const device = await openProfileLink();
  await act(async () => device.hydrate());
  await advance(SYNC_WAIT_NOTICE_MS - 1_000);
  expect(device.registry.get(toastsAtom)).toEqual([]);
  await advance(2_000);
  expect(device.registry.get(toastsAtom)).toHaveLength(1);
  expect(device.saved()).toEqual([]);
});
