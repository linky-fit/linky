import { handledWrapsKeyPrefix } from "@linky-fit/linky-core/lib/handledWrapStore";
import { sentSeenReceiptsKey } from "@linky-fit/linky-core/lib/sentSeenReceipts";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { beforeEach, describe, expect, it, vi } from "vitest";

const phone = vi.hoisted(() => {
  const events = new Array<string>();
  class FakeTable {
    readonly rows = new Map<string, string>();
    constructor(name: string) {
      events.push(`open ${name}`);
    }
    getItemSync = (key: string) => this.rows.get(key) ?? null;
    setItemSync = (key: string, value: string) =>
      void this.rows.set(key, value);
    removeItemSync = (key: string) => this.rows.delete(key);
    getAllKeysSync = () => [...this.rows.keys()];
    clearSync = () => this.rows.clear();
  }
  return { events, FakeTable, main: new FakeTable("ExpoSQLiteStorage") };
});

vi.mock("expo-sqlite", () => ({
  defaultDatabaseDirectory: "/app/Documents/SQLite",
}));
vi.mock("expo-sqlite/kv-store", () => ({
  SQLiteStorage: phone.FakeTable,
  Storage: phone.main,
}));
vi.mock("./backupExclusion", () => ({
  keepOutOfBackups: (directory: string) =>
    phone.events.push(`exclude ${directory}`),
}));

import { clearDeviceStorage, deviceStorage } from "./deviceStorage.native";

const pubkey = makeIdentity().pubkey;

const tables = () => ({
  backedUp: [...phone.main.rows.keys()],
  deviceOnly: [...deviceStorage.keys()].filter(
    (key) => !phone.main.rows.has(key),
  ),
});

beforeEach(() => {
  clearDeviceStorage();
});

describe("the phone's key-value storage", () => {
  it("opens the table for private keys only inside a directory kept out of backups", () => {
    deviceStorage.setItem("linky.outbox", "[]");

    expect(phone.events).toEqual([
      "open ExpoSQLiteStorage",
      "exclude /app/Documents/SQLite/linky-device-only",
      "open linky-device-only/kv.db",
    ]);
  });

  it("keeps the send queue and other private keys out of the backed-up table, and what a restore needs in it", () => {
    const deviceOnly = [
      "linky.outbox",
      "linky_nostr_profile_v2:npub1contact",
      "linky_nostr_status_v2:npub1contact",
      sentSeenReceiptsKey(pubkey),
      `${handledWrapsKeyPrefix(pubkey)}20000`,
      `linky.listings.published.v1.${pubkey}`,
      "linky.cashu.auto_accepted_message_ids.v1",
      "linky.local.pendingPaymentTelemetry.v1.owner",
      "linky.bank_payment_offer_spd_record.v1.offer-1",
      "linky.bank_payment_offer_stagger.v1.offer-1",
    ];
    const backedUp = [
      "linky.nostr_identity_source.v1",
      "linky.laneMigration.done.v1",
      "linky.logoutPending",
      "linky.forgetCachedLink",
      "linky.blocked_nostr_pubkeys.v1",
      "linky.local.npubCashClaimInbox.v1.owner.hash",
      "linky.proxyPaymentDebited.offer-1",
      "linky.linkshu.value.linkshu.detCounter.mint.sat.keyset",
      "linky.linkshu.value.linkshu.lostSwap.mint.sat.keyset",
      "linky.local.pendingPaymentTelemetryLock.v1.owner",
    ];
    for (const key of [...deviceOnly, ...backedUp])
      deviceStorage.setItem(key, "value");

    expect(tables()).toEqual({ backedUp, deviceOnly });
    expect(deviceStorage.getItem("linky.outbox")).toBe("value");
    deviceStorage.removeItem("linky.outbox");
    expect(deviceStorage.getItem("linky.outbox")).toBeNull();
  });

  it("clears both tables at sign-out", () => {
    deviceStorage.setItem("linky.outbox", "[]");
    deviceStorage.setItem("linky.lang", "cs");

    clearDeviceStorage();

    expect(deviceStorage.keys()).toEqual([]);
  });
});
