import { RelayUrl } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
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

it("keeps what was revoked when another device allows something else before it syncs", () => {
  const { appOwner, store } = linkyStore();
  const phone = makeConnectedAppsRepository(store);
  const other = linkyStore(appOwner).store;
  const laptop = makeConnectedAppsRepository(other);
  const connection = { ...app("app", 1), permissions: ["read", "post"] };
  runNow(phone.add(owner, connection));
  runNow(laptop.add(owner, connection));
  const permissions = (apps: typeof phone) =>
    runNow(apps.all).map((row) => row.app.permissions);

  runNow(phone.setPermissions(owner, "app", ["read"], false));
  runNow(laptop.setPermissions(owner, "app", ["zap", "files"], true));
  expect(permissions(laptop)).toEqual([["read", "post", "zap", "files"]]);
  const known = new Set(
    runNow(store.rows("meta", "setting")).map((row) => row.id),
  );
  for (const { id, key, value } of runNow(other.rows("meta", "setting")))
    if (key && value && !known.has(id))
      runNow(store.insert("meta", "setting", { id, key, value }));
  expect(permissions(phone)).toEqual([["post", "zap", "files"]]);

  runNow(phone.setPermissions(owner, "app", ["zap", "files"], false));
  runNow(phone.setPermissions(owner, "app", ["read"], true));
  expect(permissions(phone)).toEqual([["read", "post"]]);
  runNow(phone.remove(owner, connection));
  runNow(phone.setPermissions(owner, "app", ["read"], true));
  expect(permissions(phone)).toEqual([]);
});

it("leaves nothing of a removed connection", () => {
  const { store } = linkyStore();
  const apps = makeConnectedAppsRepository(store);
  runNow(apps.add(owner, app("app", 1)));
  runNow(apps.setPermissions(owner, "app", ["post"], true));
  runNow(apps.remove(owner, app("app", 1)));
  expect(runNow(store.rows("meta", "setting"))).toEqual([]);
});
