import {
  createIdFromString,
  createStore,
  Millis,
  Name,
  type EvoluError,
} from "@evolu/common";
import type { SyncState } from "@evolu/common/local-first";
import { describe, expect, it } from "vitest";
import { appOwnerFromMnemonic } from "../core";
import {
  awaitDatabaseReady,
  classifyEvoluOpenError,
  DeviceStorageUnavailableError,
  EvoluDatabaseRefusedError,
  generateDbNameFromMnemonic,
  syncStateQuotaErrors,
} from "./linkyEvolu";

const mnemonic =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const appOwner = appOwnerFromMnemonic(mnemonic);
if (!appOwner) throw new Error("invalid test mnemonic");

describe("generateDbNameFromMnemonic", () => {
  // Evolu 8 finds the Evolu 7 databases by these names; they must never change.
  it.each([
    [null, "linky-anon"],
    ["", "linky-anon"],
    [mnemonic, "linky-4cc788f4"],
    ["not a mnemonic", "linky-51eea10e"],
    ["příliš žluťoučký kůň", "linky-27ba1f9f"],
  ])("names the database of %j %j", (input, expected) => {
    expect(generateDbNameFromMnemonic(input)).toBe(expected);
  });
});

describe("awaitDatabaseReady", () => {
  it("rejects promptly when evoluError reports a refusal while the probe is pending", async () => {
    const evoluError = createStore<EvoluError | null>(null);
    const pending = awaitDatabaseReady(
      { loadQuery: () => new Promise(() => {}) },
      evoluError,
    );
    const refusal: EvoluError = {
      type: "DatabaseHeldError",
      name: Name.orThrow("linky-test"),
    };
    evoluError.set(refusal);
    await expect(pending).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof EvoluDatabaseRefusedError &&
        error.evoluError === refusal,
    );
  });
});

describe("syncStateQuotaErrors", () => {
  it("lists every writable owner with a ProtocolQuotaError route failure", () => {
    const name = Name.orThrow("linky-test");
    const quotaError = {
      type: "ProtocolQuotaError" as const,
      ownerId: appOwner.id,
      at: Millis.orThrow(1),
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
                  transportId: createIdFromString<"SyncTransport">("t"),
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
    expect(syncStateQuotaErrors(state, name)).toEqual([
      { ownerId: appOwner.id, error: quotaError },
    ]);
  });
});

describe("openLinkyStore", () => {
  it("classifies Evolu open failures consistently for recovery screens", () => {
    expect(
      classifyEvoluOpenError(
        new EvoluDatabaseRefusedError({ type: "OtherBuildRunningError" }),
      ),
    ).toBe("otherTab");
    expect(classifyEvoluOpenError(new DeviceStorageUnavailableError())).toBe(
      "storageUnavailable",
    );
    expect(classifyEvoluOpenError(new Error("boom"))).toBe("other");
  });
});
