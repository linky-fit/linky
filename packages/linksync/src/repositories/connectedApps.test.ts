import { RelayUrl } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { Effect } from "effect";
import { linkyStore, runNow } from "../testing/linky";
import {
  makeConnectedAppsRepository,
  type ConnectedApp,
} from "./connectedApps";

const owner = makeIdentity().pubkey;
const client = makeIdentity().pubkey;
const app = (id: string, connectedAtSec: number): ConnectedApp => ({
  id,
  clientPubkey: client,
  relays: [RelayUrl.make("wss://relay.test")],
  name: "n".repeat(5_000),
  url: `https://app.test/${"u".repeat(5_000)}`,
  permissions: [],
  connectedAtSec,
});

it("shows one connection per client and disconnects its older ones with it", () => {
  const { appOwner, store } = linkyStore();
  const apps = makeConnectedAppsRepository(store);
  const ids = () => runNow(apps.all).map((row) => row.app.id);
  runNow(apps.add(owner, app("first", 1)));
  runNow(apps.add(owner, app("second", 2)));
  expect(runNow(store.rows("meta", "setting"))).toHaveLength(1);

  // The client connected on another device too, while the two were offline.
  const other = linkyStore(appOwner).store;
  runNow(makeConnectedAppsRepository(other).add(owner, app("third", 3)));
  const [synced] = runNow(other.rows("meta", "setting"));
  assert(synced?.key && synced.value);
  const { id, key, value } = synced;
  runNow(store.insert("meta", "setting", { id, key, value }));
  expect(ids()).toEqual(["third"]);
  // The second connection's logout arrives late.
  runNow(apps.remove(owner, app("second", 2)));
  runNow(apps.remove(owner, app("second", 2)));
  expect(ids()).toEqual(["third"]);
  // This device's clock runs behind the one that connected the third.
  runNow(apps.add(owner, app("fourth", 2)));
  const [fourth] = runNow(apps.all);
  assert(fourth?.app.id === "fourth");
  runNow(apps.remove(owner, fourth.app));
  expect(ids()).toEqual([]);
});

it("refuses a change too long to store or to a removed connection", () => {
  const apps = makeConnectedAppsRepository(linkyStore().store);
  runNow(apps.add(owner, app("app", 1)));
  const [stored] = runNow(apps.all);
  assert(stored !== undefined);
  const allow = (count: number) =>
    runNow(
      Effect.isSuccess(
        apps.update(owner, {
          ...stored.app,
          permissions: Array.from(
            { length: count },
            (_, k) => `sign_event:${k}`,
          ),
        }),
      ),
    );
  expect(allow(90)).toBe(false);
  expect(runNow(apps.all)).toEqual([stored]);
  expect(allow(1)).toBe(true);
  runNow(apps.remove(owner, stored.app));
  expect(allow(2)).toBe(false);
  expect(runNow(apps.all)).toEqual([]);
});
