// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  finishPendingLogout,
  isLogoutPending,
  markLogoutPending,
} from "./logoutWipe.web";

const opfsEntries = new Set<string>();
const indexedDbs = new Set<string>();
let opfsLocked = false;
/** The stored nsec each time an OPFS entry was being removed. */
const nsecAtOpfsRemoval: Array<string | null> = [];

const stubGlobal = (target: object, key: string, value: unknown) =>
  Object.defineProperty(target, key, { value, configurable: true });

beforeEach(() => {
  opfsEntries.clear();
  indexedDbs.clear();
  opfsLocked = false;
  nsecAtOpfsRemoval.length = 0;
  stubGlobal(navigator, "locks", {
    request: (_name: string, callback: () => Promise<void>) => callback(),
  });
  stubGlobal(navigator, "storage", {
    getDirectory: () =>
      Promise.resolve({
        keys: async function* () {
          yield* [...opfsEntries];
        },
        removeEntry: (name: string) => {
          nsecAtOpfsRemoval.push(localStorage.getItem("linky.nostr_nsec"));
          if (opfsLocked) {
            return Promise.reject(
              new DOMException("in use", "NoModificationAllowedError"),
            );
          }
          opfsEntries.delete(name);
          return Promise.resolve();
        },
      }),
  });
  stubGlobal(globalThis, "indexedDB", {
    databases: () =>
      Promise.resolve([...indexedDbs].map((name) => ({ name, version: 1 }))),
    deleteDatabase: (name: string) => {
      const request: { onsuccess?: () => void } = {};
      queueMicrotask(() => {
        indexedDbs.delete(name);
        request.onsuccess?.();
      });
      return request;
    },
  });
});

afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.useRealTimers();
});

describe("finishPendingLogout", () => {
  it("deletes the Evolu databases, IndexedDB and web storage", async () => {
    opfsEntries.add(".linky-445780c6").add(".linky-anon");
    indexedDbs.add("linky-inspector");
    localStorage.setItem("linky.nostr_nsec", "nsec1...");
    sessionStorage.setItem("linky.in_memory_session.v1", "1");
    markLogoutPending();

    await finishPendingLogout();

    expect(opfsEntries.size).toBe(0);
    expect(indexedDbs.size).toBe(0);
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it("leaves a fresh session alone once another tab finished the wipe", async () => {
    opfsEntries.add(".linky-anon");
    localStorage.setItem("linky.lang", "cs");

    await finishPendingLogout();

    expect(opfsEntries.size).toBe(1);
    expect(localStorage.getItem("linky.lang")).toBe("cs");
  });

  it("keeps the logout pending while another tab holds the database open", async () => {
    vi.useFakeTimers();
    opfsEntries.add(".linky-445780c6");
    opfsLocked = true;
    markLogoutPending();

    localStorage.setItem("linky.nostr_nsec", "nsec1...");
    localStorage.setItem("linky.nostr_slip39_seed", "seed words");
    localStorage.setItem("linky.cashu_bip85_mnemonic", "cashu words");

    const result = finishPendingLogout();
    const assertion = expect(result).rejects.toThrow("Close other Linky tabs");
    await vi.advanceTimersByTimeAsync(11_000);
    await assertion;

    expect(isLogoutPending()).toBe(true);
    expect(opfsEntries.size).toBe(1);
    // The identity went before the database files were touched.
    expect(nsecAtOpfsRemoval.length).toBeGreaterThan(0);
    expect(nsecAtOpfsRemoval.every((nsec) => nsec === null)).toBe(true);
    expect(
      [
        "linky.nostr_nsec",
        "linky.nostr_slip39_seed",
        "linky.cashu_bip85_mnemonic",
      ].map((key) => localStorage.getItem(key)),
    ).toEqual([null, null, null]);
  });
});
