import { SecretsNotSaved } from "@linky-fit/linky-core/platform/identitySecrets";
import { describe, expect, it } from "vitest";
import { makeNativeSecrets, type SecureStoreApi } from "./nativeSecrets";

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

  it("keeps a replaced single entry when the store fails it, so the active nsec never goes missing", async () => {
    const { api, items } = fakeSecureStore();
    items.set("linky.nostr_nsec", "nsec1old");
    let readable = true;
    const unreadableAfterWrite: SecureStoreApi = {
      ...api,
      getItemAsync: (key) =>
        readable
          ? api.getItemAsync(key)
          : Promise.reject(new Error("User interaction is not allowed")),
      setItemAsync: async (key, value) => {
        await api.setItemAsync(key, value);
        readable = false;
      },
    };

    await expect(
      makeNativeSecrets(unreadableAfterWrite).store.writeSet({
        "linky.nostr_nsec": "nsec1new",
      }),
    ).rejects.toBeInstanceOf(SecretsNotSaved);
    expect(items.get("linky.nostr_nsec")).toBe("nsec1new");

    const refusing = fakeSecureStore({ refuse: ["linky.nostr_nsec"] });
    refusing.items.set("linky.nostr_nsec", "nsec1old");
    await expect(
      makeNativeSecrets(refusing.api).store.writeSet({
        "linky.nostr_nsec": "nsec1new",
      }),
    ).rejects.toBeInstanceOf(SecretsNotSaved);
    expect(refusing.items.get("linky.nostr_nsec")).toBe("nsec1old");
  });

  it("writes a set in order, so a save cut short holds none of the later entries", async () => {
    const { api, items } = fakeSecureStore();
    const cutShort: SecureStoreApi = {
      ...api,
      setItemAsync: (key, value) =>
        key === "linky.initialMnemonic"
          ? new Promise(() => {})
          : api.setItemAsync(key, value),
    };

    void makeNativeSecrets(cutShort).store.writeSet({
      "linky.initialMnemonic": "abandon abandon",
      "linky.nostr_nsec": "nsec1abc",
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(items.has("linky.nostr_nsec")).toBe(false);
  });
});
