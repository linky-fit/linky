import {
  encodeNsec,
  derivePubkey,
  encodeNpub,
  NostrSecretKey,
} from "@linky-fit/linkstr";
import {
  claimedOwnLightningAddressAtom,
  myProfileAtom,
} from "@linky-fit/linky-core/state/contacts/profiles";
import {
  makeTestAppRegistry,
  signedInSession,
} from "@linky-fit/linky-core/testing/appRegistry";
import { createSecretKey } from "@linky-fit/linky-core/testing/nostrKeys";
import * as Clipboard from "expo-clipboard";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { ProfileView } from "./ProfileView";

const secretKey = NostrSecretKey.make(createSecretKey(5));
const npub = encodeNpub(derivePubkey(secretKey));

const renderProfile = async (
  registry = makeTestAppRegistry({
    session: signedInSession({ nsec: encodeNsec(secretKey) }),
  }),
) => {
  registry.set(myProfileAtom, {
    name: "Alice",
    picture: null,
    lnAddress: "alice@linky.fit",
    status: "On a hike",
  });
  return render(<ProfileView />, registry);
};

const openShareSheet = async () => {
  const container = await renderProfile();
  await act(async () =>
    container
      .querySelector<HTMLElement>('[data-testid="profile-share"]')
      ?.click(),
  );
  return (label: string) =>
    [
      ...document.body.querySelectorAll<HTMLElement>(
        '[data-testid="profile-share-action"]',
      ),
    ].find((row) => row.textContent === label);
};

describe("ProfileView", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.mocked(Clipboard.setStringAsync).mockClear();
  });

  it("congratulates on an address the editor just bought, once", async () => {
    const registry = makeTestAppRegistry({
      session: signedInSession({ nsec: encodeNsec(secretKey) }),
    });
    registry.set(claimedOwnLightningAddressAtom, "alice@linky.fit");
    await renderProfile(registry);
    const dialog = () =>
      document.body.querySelector(
        '[data-testid="profile-own-ln-address-claimed"]',
      );
    expect(dialog()?.textContent).toContain("alice@linky.fit");
    await act(async () =>
      [...(dialog()?.querySelectorAll<HTMLElement>("button") ?? [])]
        .find((button) => button.textContent === "Done")
        ?.click(),
    );
    expect(registry.get(claimedOwnLightningAddressAtom)).toBeNull();
  });

  it("shows the published name, lightning address and status", async () => {
    const container = await renderProfile();
    expect(
      container.querySelector('[data-testid="profile-name"]')?.textContent,
    ).toBe("Alice");
    expect(container.textContent).toContain("alice@linky.fit");
    expect(
      container.querySelector('[data-testid="profile-status"]')?.textContent,
    ).toBe("On a hike");
  });

  it("copies the npub from the share sheet", async () => {
    const action = await openShareSheet();
    await act(async () => action("Copy npub")?.click());
    expect(Clipboard.setStringAsync).toHaveBeenCalledExactlyOnceWith(npub);
  });

  it("copies the profile link, which names the npub until a linky.fit name is owned", async () => {
    const action = await openShareSheet();
    await act(async () => action("Copy profile link")?.click());
    expect(Clipboard.setStringAsync).toHaveBeenCalledExactlyOnceWith(
      `https://linky.fit/p/${npub}`,
    );
  });

  it("offers the system share only where the browser has one", async () => {
    vi.stubGlobal("navigator", { ...navigator, share: undefined });
    const without = await openShareSheet();
    expect(without("Share")).toBeUndefined();
    vi.stubGlobal("navigator", { ...navigator, share: vi.fn() });
    const withShare = await openShareSheet();
    expect(withShare("Share")).toBeDefined();
  });
});
