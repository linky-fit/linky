import * as Ev from "@evolu/common";
import type { SyncState } from "@evolu/common/local-first";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { appOwnerFromMnemonic, makeInMemoryShardDb } from "../core";
import { linkyTableColumns, type LinkyDbSchema } from "../model";
import { makeSettingsRepository } from "../repositories";
import { memoryKeyValueStorage } from "../testing/helpers";
import * as LE from "./linkyEvolu";

const mnemonic =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const appOwner = appOwnerFromMnemonic(mnemonic)!;
const hKey = `linky.shards.awaitingFirstHydration.${appOwner.id}`;
const settle = () => new Promise((r) => setTimeout(r, 0));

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
    const pending = LE.awaitDatabaseReady(
      { loadQuery: () => new Promise(() => {}) },
      errStore,
    );
    const name = Ev.Name.orThrow("linky-test");
    const refusal: Ev.EvoluError = { type: "DatabaseHeldError", name };
    errStore.set(refusal);
    await expect(pending).rejects.toSatisfy(
      (e: unknown) =>
        e instanceof LE.EvoluDatabaseRefusedError && e.evoluError === refusal,
    );
    expect([
      LE.classifyEvoluOpenError(
        new LE.EvoluDatabaseRefusedError({ type: "OtherBuildRunningError" }),
      ),
      LE.classifyEvoluOpenError(new LE.DeviceStorageUnavailableError()),
      LE.classifyEvoluOpenError(new Error("boom")),
    ]).toEqual(["otherTab", "storageUnavailable", "other"]);

    const quotaError = {
      type: "ProtocolQuotaError" as const,
      ownerId: appOwner.id,
      at: Ev.Millis.orThrow(1),
    };
    const state: SyncState = {
      transports: [],
      tenants: [
        {
          type: "Active",
          name,
          owners: [
            {
              type: "Writable",
              ownerId: appOwner.id,
              routes: [
                {
                  type: "Pending",
                  transportId: Ev.createIdFromString<"SyncTransport">("t"),
                  failure: quotaError,
                  skippedError: null,
                  completeAt: null,
                  lastSentAt: null,
                  lastReceivedAt: null,
                },
              ],
            },
          ],
        },
      ],
    };
    expect(LE.syncStateQuotaErrors(state, name)).toEqual([
      { ownerId: appOwner.id, error: quotaError },
    ]);

    const rec = ["wss://evolu.eu.freedomrelay.dev", "wss://evolu.linky.fit"];
    const free = "wss://free.evoluhq.com";
    const custom = "wss://sync.example.com";
    const openR = (
      kv: ReturnType<typeof memoryKeyValueStorage>,
      hasStoredAccount = false,
      onEvent?: (e: LE.LinkyEvoluEvent) => void,
    ) =>
      LE.makeEvoluRelaySettings(kv, {
        envDefaults: [],
        recommended: rec,
        hasStoredAccount,
        ...(onEvent ? { onEvent } : {}),
      });

    const kv1 = memoryKeyValueStorage();
    openR(kv1).setUrls([custom]);
    const r1 = openR(kv1);
    expect([
      r1.configuredUrls(),
      [...rec, custom].map(r1.isRecommended),
    ]).toEqual([
      [...rec, custom],
      [true, true, false],
    ]);

    const kv2 = memoryKeyValueStorage();
    const ev2: LE.LinkyEvoluEvent[] = [];
    expect([
      openR(kv2, true, (e) => ev2.push(e)).activeUrls(),
      kv2.getItem("linky.evoluServers.user.v1"),
      ev2,
    ]).toEqual([
      [...rec, free],
      JSON.stringify([free]),
      [
        {
          _tag: "UserRelaysMigrated",
          legacyServerUrls: [],
          defaultsRemoved: false,
          isExistingInstall: true,
        },
      ],
    ]);

    const kv3 = memoryKeyValueStorage({
      "linky.evoluServers.v1": JSON.stringify([custom]),
      "linky.evoluServers.defaultRemoved.v1": "true",
      "linky.evoluServers.disabled.v1": JSON.stringify([rec[0]]),
    });
    openR(kv3);
    kv3.setItem("linky.evoluServers.v1", JSON.stringify([free]));
    const ev3: LE.LinkyEvoluEvent[] = [];
    expect([openR(kv3, false, (e) => ev3.push(e)).activeUrls(), ev3]).toEqual([
      [rec[1], custom],
      [],
    ]);

    const openAcc = (
      kv: ReturnType<typeof memoryKeyValueStorage>,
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
      void Effect.runPromise(
        makeSettingsRepository(store).set("allowTestMints", true),
      ).then(() => void (written = true));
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

    const kv = memoryKeyValueStorage();
    LE.markAwaitingFirstHydration(kv, "not a mnemonic");
    expect(kv.items.size).toBe(0);
    LE.markAwaitingFirstHydration(kv, mnemonic);
    expect(LE.isAwaitingFirstHydration(kv, appOwner.id)).toBe(true);
    const acc = openAcc(kv);
    await settle();
    expect(acc.written()).toBe(false);
    await acc.hydrate();
    expect([
      acc.written(),
      LE.isAwaitingFirstHydration(kv, appOwner.id),
    ]).toEqual([true, false]);

    kv.setItem(hKey, "1");
    const oldTab = openAcc(kv);
    await settle();
    LE.markAwaitingFirstHydration(kv, mnemonic);
    const wipe = kv.getItem(hKey);
    expect(wipe && wipe !== "1").toBe(true);
    await oldTab.hydrate();
    expect(kv.getItem(hKey)).toBe(wipe);
    const newTab = openAcc(kv);
    await settle();
    expect(newTab.written()).toBe(false);
    await newTab.hydrate();
    expect([newTab.written(), kv.getItem(hKey)]).toEqual([true, null]);

    const kvNoRelay = memoryKeyValueStorage();
    LE.markAwaitingFirstHydration(kvNoRelay, mnemonic);
    const m = kvNoRelay.getItem(hKey);
    const noRelay = openAcc(kvNoRelay, false);
    await noRelay.hydrate();
    expect([noRelay.written(), kvNoRelay.getItem(hKey)]).toEqual([false, m]);

    const kvMem = memoryKeyValueStorage();
    const mem = openAcc(kvMem, true, true);
    await settle();
    expect(mem.written()).toBe(false);
    await mem.hydrate();
    expect([mem.written(), kvMem.items.size]).toEqual([true, 0]);
  });
});
