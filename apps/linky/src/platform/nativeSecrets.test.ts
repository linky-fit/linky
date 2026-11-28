import { describe, expect, it } from "vitest";
import {
  makeNativeSecrets,
  SecretsNotSaved,
  type SecureStoreApi,
} from "./nativeSecrets";

const fakeSecureStore = ({
  refuse = [],
  failReads = false,
}: {
  readonly refuse?: ReadonlyArray<string>;
  readonly failReads?: boolean;
} = {}) => {
  const items = new Map<string, string>();
  const api: SecureStoreApi = {
    getItemAsync: (key) =>
      failReads
        ? Promise.reject(new Error("User interaction is not allowed"))
        : Promise.resolve(items.get(key) ?? null),
    setItemAsync: (key, value) => {
      if (refuse.includes(key))
        return Promise.reject(new Error("Could not encrypt the value"));
      items.set(key, value);
      return Promise.resolve();
    },
    deleteItemAsync: (key) => Promise.resolve(void items.delete(key)),
  };
  return { api, items };
};

describe("makeNativeSecrets", () => {
  it("reads Found, Missing, and Unavailable", async () => {
    const { api, items } = fakeSecureStore();
    items.set("linky.nostr_nsec", " nsec1abc ");
    const { read } = makeNativeSecrets(api);

    expect(await read("linky.nostr_nsec")).toEqual({
      _tag: "Found",
      value: "nsec1abc",
    });
    expect(await read("linky.initialMnemonic")).toEqual({ _tag: "Missing" });

    const locked = makeNativeSecrets(fakeSecureStore({ failReads: true }).api);
    expect(await locked.read("linky.nostr_nsec")).toEqual({
      _tag: "Unavailable",
      cause: "User interaction is not allowed",
    });
  });

  it("saves a set and removes an emptied entry", async () => {
    const { api, items } = fakeSecureStore();
    items.set("linky.nostr_attached_nsec", "nsec1old");
    const { store } = makeNativeSecrets(api);

    await store.writeSet({
      "linky.nostr_nsec": "nsec1abc",
      "linky.nostr_attached_nsec": "",
    });

    expect(Object.fromEntries(items)).toEqual({
      "linky.nostr_nsec": "nsec1abc",
    });
  });

  it("rejects a refused set and keeps none of it", async () => {
    const { api, items } = fakeSecureStore({
      refuse: ["linky.initialMnemonic"],
    });
    const { store } = makeNativeSecrets(api);

    const writing = store.writeSet({
      "linky.nostr_nsec": "nsec1abc",
      "linky.initialMnemonic": "abandon abandon",
    });

    await expect(writing).rejects.toBeInstanceOf(SecretsNotSaved);
    await expect(writing).rejects.toMatchObject({
      keys: ["linky.initialMnemonic"],
    });
    expect(items.size).toBe(0);
  });
});
