import * as Ev from "@evolu/common";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { appOwnerFromMnemonic, makeInMemoryShardDb } from "../core";
import { linkyTableColumns, type LinkyDbSchema } from "../model";
import { makeSettingsRepository } from "../repositories";
import * as H from "../testing/helpers";
import * as LE from "./linkyEvolu";

const {
  memoryKeyValueStorage: memKv,
  settle,
  syncStateOf,
  testTransportId: tId,
} = H;
const mnemonic =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const appOwner = appOwnerFromMnemonic(mnemonic)!;
const hKey = `linky.shards.awaitingFirstHydration.${appOwner.id}`;

describe("linkyEvolu", () => {
  it.each([
    [null, "linky-anon"],
    ["", "linky-anon"],
    [mnemonic, "linky-4cc788f4"],
    ["not a mnemonic", "linky-51eea10e"],
    ["příliš žluťoučký kůň", "linky-27ba1f9f"],
  ])("generateDbNameFromMnemonic(%j) === %j", (input, expected) => {
    expect(LE.generateDbNameFromMnemonic(input)).toBe(expected);
  });

  it("handles refusals, classification, quota errors, relay migration, and first hydration", async () => {
    const errStore = Ev.createStore<Ev.EvoluError | null>(null);
    const never = { loadQuery: () => new Promise<never>(() => {}) };
    const pending = LE.awaitDatabaseReady(never, errStore);
    const name = Ev.Name.orThrow("linky-test");
    const refusal: Ev.EvoluError = { type: "DatabaseHeldError", name };
    errStore.set(refusal);
    await expect(pending).rejects.toSatisfy(
      (e: unknown) =>
        e instanceof LE.EvoluDatabaseRefusedError && e.evoluError === refusal,
    );
    const errs = [
      new LE.EvoluDatabaseRefusedError({ type: "OtherBuildRunningError" }),
      new LE.DeviceStorageUnavailableError(),
      new Error("boom"),
    ];
    const gotCls = errs.map(LE.classifyEvoluOpenError);
    expect(gotCls).toEqual(["otherTab", "storageUnavailable", "other"]);

    const quotaError = {
      type: "ProtocolQuotaError" as const,
      ownerId: appOwner.id,
      at: Ev.Millis.orThrow(1),
    };
    const nulls = {
      skippedError: null,
      completeAt: null,
      lastSentAt: null,
      lastReceivedAt: null,
    };
    const route = {
      type: "Pending" as const,
      transportId: tId,
      failure: quotaError,
      ...nulls,
    };
    const qState = syncStateOf(name, [appOwner.id], route);
    const qErrs = LE.syncStateQuotaErrors(qState, name);
    expect(qErrs).toEqual([{ ownerId: appOwner.id, error: quotaError }]);

    const rec = ["wss://evolu.eu.freedomrelay.dev", "wss://evolu.linky.fit"];
    const [free, custom] = ["wss://free.evoluhq.com", "wss://sync.example.com"];
    const openR = (
      kv: ReturnType<typeof memKv>,
      hasStoredAccount = false,
      onEvent?: (e: LE.LinkyEvoluEvent) => void,
    ) =>
      LE.makeEvoluRelaySettings(kv, {
        envDefaults: [],
        recommended: rec,
        hasStoredAccount,
        ...(onEvent && { onEvent }),
      });

    const kv1 = memKv();
    openR(kv1).setUrls([custom]);
    const r1 = openR(kv1);
    expect(r1.configuredUrls()).toEqual([...rec, custom]);
    expect([...rec, custom].map(r1.isRecommended)).toEqual([true, true, false]);

    const kv2 = memKv();
    const ev2: LE.LinkyEvoluEvent[] = [];
    expect(openR(kv2, true, (e) => ev2.push(e)).activeUrls()).toEqual([
      ...rec,
      free,
    ]);
    expect(kv2.getItem("linky.evoluServers.user.v1")).toBe(
      JSON.stringify([free]),
    );
    expect(ev2).toEqual([
      {
        _tag: "UserRelaysMigrated",
        legacyServerUrls: [],
        defaultsRemoved: false,
        isExistingInstall: true,
      },
    ]);

    const kv3 = memKv({
      "linky.evoluServers.v1": JSON.stringify([custom]),
      "linky.evoluServers.defaultRemoved.v1": "true",
      "linky.evoluServers.disabled.v1": JSON.stringify([rec[0]]),
    });
    openR(kv3);
    kv3.setItem("linky.evoluServers.v1", JSON.stringify([free]));
    const ev3: LE.LinkyEvoluEvent[] = [];
    expect(openR(kv3, false, (e) => ev3.push(e)).activeUrls()).toEqual([
      rec[1],
      custom,
    ]);
    expect(ev3).toEqual([]);

    const openAcc = (
      kv: ReturnType<typeof memKv>,
      hasEvoluRelay = true,
      memoryOnly = false,
    ) => {
      const db = makeInMemoryShardDb<LinkyDbSchema>(linkyTableColumns, {
        holdSync: true,
      });
      const store = LE.createAccountStore(db, appOwner, {
        kv,
        hasEvoluRelay,
        memoryOnly,
      });
      Effect.runSync(store.reconcileSync());
      let written = false;
      const set = makeSettingsRepository(store).set("allowTestMints", true);
      void Effect.runPromise(set).then(() => void (written = true));
      return {
        written: () => written,
        hydrate: async () => {
          Effect.runSync(store.syncOwners()).forEach((o) =>
            db.finishSync(o.id),
          );
          await settle();
        },
      };
    };

    const kv = memKv();
    LE.markAwaitingFirstHydration(kv, "not a mnemonic");
    expect(kv.items.size).toBe(0);
    LE.markAwaitingFirstHydration(kv, mnemonic);
    expect(LE.isAwaitingFirstHydration(kv, appOwner.id)).toBe(true);
    const acc = openAcc(kv);
    await settle();
    expect(acc.written()).toBe(false);
    await acc.hydrate();
    expect(acc.written()).toBe(true);
    expect(LE.isAwaitingFirstHydration(kv, appOwner.id)).toBe(false);

    kv.setItem(hKey, "1");
    const oldTab = openAcc(kv);
    await settle();
    LE.markAwaitingFirstHydration(kv, mnemonic);
    const wipe = kv.getItem(hKey);
    expect(Boolean(wipe && wipe !== "1")).toBe(true);
    await oldTab.hydrate();
    expect(kv.getItem(hKey)).toBe(wipe);
    const newTab = openAcc(kv);
    await settle();
    expect(newTab.written()).toBe(false);
    await newTab.hydrate();
    expect(newTab.written()).toBe(true);
    expect(kv.getItem(hKey)).toBeNull();

    const kvNoRelay = memKv();
    LE.markAwaitingFirstHydration(kvNoRelay, mnemonic);
    const m = kvNoRelay.getItem(hKey);
    const noRelay = openAcc(kvNoRelay, false);
    await noRelay.hydrate();
    expect(noRelay.written()).toBe(false);
    expect(kvNoRelay.getItem(hKey)).toBe(m);

    const kvMem = memKv();
    const mem = openAcc(kvMem, true, true);
    await settle();
    expect(mem.written()).toBe(false);
    await mem.hydrate();
    expect(mem.written()).toBe(true);
    expect(kvMem.items.size).toBe(0);
  });
});
