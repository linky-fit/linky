// @vitest-environment jsdom
import { SecretsNotSaved } from "@linky-fit/linky-core/platform/identitySecrets";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  readBrowserSecret,
  readBrowserSecretOrFailure,
  strictBrowserSecretStore,
} from "./secrets.web";

const refuse = (method: "getItem" | "setItem" | "removeItem") =>
  vi.spyOn(Storage.prototype, method).mockImplementation(() => {
    throw new DOMException("Storage refused", "SecurityError");
  });

describe("browser secrets", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it("reads a thrown read as unavailable for the Expo app and as missing for the Vite app", () => {
    refuse("getItem");

    expect(readBrowserSecretOrFailure("linky.nostr_nsec")).toMatchObject({
      _tag: "Unavailable",
    });
    expect(readBrowserSecret("linky.nostr_nsec")).toEqual({ _tag: "Missing" });
  });

  it("tells an empty device from a held secret", () => {
    expect(readBrowserSecretOrFailure("linky.nostr_nsec")).toEqual({
      _tag: "Missing",
    });
    localStorage.setItem("linky.nostr_nsec", "nsec1held");
    expect(readBrowserSecretOrFailure("linky.nostr_nsec")).toEqual({
      _tag: "Found",
      value: "nsec1held",
    });
  });

  it("rejects a read, a write or a removal the storage refuses", async () => {
    refuse("getItem");
    await expect(
      strictBrowserSecretStore.read("linky.nostr_nsec"),
    ).rejects.toThrow("Storage refused");
    vi.restoreAllMocks();

    refuse("setItem");
    await expect(
      strictBrowserSecretStore.writeSet({ "linky.nostr_nsec": "nsec1new" }),
    ).rejects.toEqual(new SecretsNotSaved(["linky.nostr_nsec"]));
    vi.restoreAllMocks();

    refuse("removeItem");
    await expect(
      strictBrowserSecretStore.remove("linky.nostr_nsec"),
    ).rejects.toThrow("did not remove linky.nostr_nsec");
  });
});
