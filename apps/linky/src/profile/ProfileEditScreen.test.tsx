import {
  AllRelaysUnreachable,
  derivePubkey,
  encodeNpub,
  encodeNsec,
  NostrSecretKey,
  ProfileFetchResult,
  ProfileMetadata,
  ProfileUpdated,
  StatusUpdated,
  UnixSeconds,
} from "@linky-fit/linkstr";
import {
  myProfileAtom,
  myProfileMetadataAtom,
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
  fetchProfile: vi.fn(),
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
const pubkey = derivePubkey(secretKey);
const npub = encodeNpub(pubkey);

const testIdOf = (container: HTMLElement, testId: string) =>
  container.querySelector<HTMLInputElement>(`[data-testid="${testId}"]`);

const typeInto = (input: HTMLInputElement | null, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set?.call(input, value);
    input?.dispatchEvent(new Event("input", { bubbles: true }));
  });

describe("ProfileEditScreen", () => {
  it("offers save once a field changed, publishes the profile and caches it, then opens the profile", async () => {
    relays.fetchProfile.mockResolvedValue(
      Exit.succeed(new ProfileFetchResult({ profile: null, status: null })),
    );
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

  it.each([
    [
      "drops the npub…@linky.fit nip05 older versions published",
      `${npub}@linky.fit`,
      undefined,
    ],
    [
      "keeps a handle on another domain",
      "alice@example.com",
      "alice@example.com",
    ],
  ])("%s at the next save", async (_, nip05, published) => {
    relays.fetchProfile.mockResolvedValue(
      Exit.succeed(new ProfileFetchResult({ profile: null, status: null })),
    );
    const registry = makeTestAppRegistry({
      ports: memoryKvPorts().ports,
      session: signedInSession({ nsec: encodeNsec(secretKey) }),
    });
    registry.set(myProfileAtom, {
      name: "Alice",
      picture: null,
      lnAddress: `${npub}@linky.fit`,
      status: null,
    });
    registry.set(
      myProfileMetadataAtom,
      new ProfileMetadata({ name: "Alice", lud16: `${npub}@linky.fit`, nip05 }),
    );
    registry.set(ownedLightningAddressesAtom, {
      addresses: [],
      loading: false,
    });
    const container = await render(<ProfileEditScreen />, registry);
    await settle();
    await typeInto(testIdOf(container, "profile-edit-name"), "Alice B");
    await act(async () => testIdOf(container, "profile-save")?.click());
    await settle();
    expect(relays.publishProfile).toHaveBeenLastCalledWith(
      expect.objectContaining({ name: "Alice B" }),
    );
    expect(relays.publishProfile).toHaveBeenLastCalledWith(
      published === undefined
        ? expect.not.objectContaining({ nip05: expect.anything() })
        : expect.objectContaining({ nip05: published }),
    );
  });

  it("waits for the published profile and status before it seeds the form, so a name-only edit keeps them", async () => {
    let answer: (exit: Exit.Exit<ProfileFetchResult>) => void = () => {};
    relays.fetchProfile.mockReturnValue(
      new Promise((resolve) => (answer = resolve)),
    );
    const registry = makeTestAppRegistry({
      ports: memoryKvPorts().ports,
      session: signedInSession({ nsec: encodeNsec(secretKey) }),
    });
    registry.set(ownedLightningAddressesAtom, {
      addresses: [],
      loading: false,
    });
    const container = await render(<ProfileEditScreen />, registry);
    await settle();
    expect(testIdOf(container, "profile-edit-name")).toBeNull();
    expect(testIdOf(container, "profile-save")).toBeNull();

    await act(async () =>
      answer(
        Exit.succeed(
          new ProfileFetchResult({
            profile: new ProfileUpdated({
              pubkey,
              metadata: new ProfileMetadata({
                name: "Alice",
                picture: "https://example.com/alice.png",
                lud16: "alice@example.com",
              }),
              updatedAt: UnixSeconds.make(100),
            }),
            status: new StatusUpdated({
              pubkey,
              content: "Hiking",
              expiresAt: null,
              updatedAt: UnixSeconds.make(100),
            }),
          }),
        ),
      ),
    );
    await settle();
    expect(testIdOf(container, "profile-edit-name")?.value).toBe("Alice");
    expect(testIdOf(container, "profile-edit-status")?.value).toBe("Hiking");

    await typeInto(testIdOf(container, "profile-edit-name"), "Alice B");
    await act(async () => testIdOf(container, "profile-save")?.click());
    await settle();
    expect(relays.publishProfile).toHaveBeenLastCalledWith(
      expect.objectContaining({
        name: "Alice B",
        picture: "https://example.com/alice.png",
        lud16: "alice@example.com",
      }),
    );
    expect(relays.publishStatus).toHaveBeenLastCalledWith(
      expect.objectContaining({ content: "Hiking" }),
    );
  });

  it("asks for the status answer, so an answered profile with an unanswered status is a read failure", async () => {
    relays.fetchProfile.mockImplementation(
      async (_pubkey, options?: { requireStatusAnswer?: boolean }) =>
        options?.requireStatusAnswer === true
          ? Exit.fail(new AllRelaysUnreachable({ failures: [] }))
          : Exit.succeed(
              new ProfileFetchResult({
                profile: new ProfileUpdated({
                  pubkey,
                  metadata: new ProfileMetadata({ name: "Alice" }),
                  updatedAt: UnixSeconds.make(100),
                }),
                status: null,
              }),
            ),
    );
    const registry = makeTestAppRegistry({
      ports: memoryKvPorts().ports,
      session: signedInSession({ nsec: encodeNsec(secretKey) }),
    });
    const container = await render(<ProfileEditScreen />, registry);
    await settle();
    expect(testIdOf(container, "profile-edit-name")).toBeNull();
    expect(testIdOf(container, "profile-read-retry")).not.toBeNull();
  });
});
