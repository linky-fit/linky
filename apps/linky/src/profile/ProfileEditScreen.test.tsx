import {
  derivePubkey,
  encodeNpub,
  encodeNsec,
  NostrSecretKey,
} from "@linky-fit/linkstr";
import {
  myProfileAtom,
  ownedLightningAddressesAtom,
} from "@linky-fit/linky-core/state/contacts/profiles";
import {
  makeTestAppRegistry,
  memoryKvPorts,
  signedInSession,
} from "@linky-fit/linky-core/testing/appRegistry";
import { createSecretKey } from "@linky-fit/linky-core/testing/nostrKeys";
import { Exit } from "effect";
import { router } from "expo-router";
import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { render, settle } from "../../test/render";

const relays = vi.hoisted(() => ({
  publishProfile: vi.fn(async () => Exit.succeed(undefined)),
  publishStatus: vi.fn(async () => Exit.succeed(undefined)),
}));
vi.mock("@linky-fit/linkstr-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@linky-fit/linkstr-react")>()),
  useLinkstrCommands: () => relays,
}));
vi.mock(
  "@linky-fit/linky-core/react/profile/useProxyPaymentCurrencies",
  () => ({ useOwnProxyPaymentCurrencies: () => [] }),
);

import { ProfileEditScreen } from "./ProfileEditScreen";

const secretKey = NostrSecretKey.make(createSecretKey(6));
const npub = encodeNpub(derivePubkey(secretKey));

describe("ProfileEditScreen", () => {
  it("offers save once a field changed, publishes the profile and caches it, then opens the profile", async () => {
    const { ports } = memoryKvPorts();
    const registry = makeTestAppRegistry({
      ports,
      session: signedInSession({ nsec: encodeNsec(secretKey) }),
    });
    registry.set(myProfileAtom, {
      name: "Alice",
      picture: "https://example.com/alice.png",
      lnAddress: "alice@example.com",
      status: null,
    });
    registry.set(ownedLightningAddressesAtom, {
      addresses: [],
      loading: false,
    });
    const container = await render(<ProfileEditScreen />, registry);
    await settle();
    const save = () =>
      container.querySelector<HTMLElement>('[data-testid="profile-save"]');
    const name = container.querySelector<HTMLInputElement>(
      '[data-testid="profile-edit-name"]',
    );
    expect(name?.value).toBe("Alice");
    expect(save()).toBeNull();

    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set;
      setValue?.call(name, "Alice B");
      name?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(save()).not.toBeNull();

    await act(async () => save()?.click());
    await settle();
    expect(relays.publishProfile).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Alice B", lud16: "alice@example.com" }),
    );
    expect(ports.kv.getItem(`linky_nostr_profile_v2:${npub}`)).toContain(
      "Alice B",
    );
    expect(registry.get(myProfileAtom).name).toBe("Alice B");
    expect(router.navigate).toHaveBeenCalledWith("/profile");
  });
});
