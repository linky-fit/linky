import { encodeNsec, NostrSecretKey } from "@linky-fit/linkstr";
import { installDistribution } from "@linky-fit/linky-core/platform/features";
import { ownedLightningAddressesAtom } from "@linky-fit/linky-core/state/contacts/profiles";
import {
  makeTestAppRegistry,
  signedInSession,
} from "@linky-fit/linky-core/testing/appRegistry";
import { createSecretKey } from "@linky-fit/linky-core/testing/nostrKeys";
import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { byTestId, press, typeInto } from "../../test/dom";
import { render } from "../../test/render";
import { ProfileEditScreen } from "./ProfileEditScreen";

vi.mock("./useOwnProfileRead", () => ({
  useOwnProfileRead: () => ({ read: "read" }),
}));
vi.mock(
  "@linky-fit/linky-core/react/profile/useProxyPaymentCurrencies",
  () => ({
    useOwnProxyPaymentCurrencies: () => [],
  }),
);

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("allows existing addresses on the App Store without requesting a purchase invoice", async () => {
  installDistribution("appStore");
  vi.useFakeTimers();
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  const registry = makeTestAppRegistry({
    session: signedInSession({
      nsec: encodeNsec(NostrSecretKey.make(createSecretKey(11))),
    }),
  });
  registry.set(ownedLightningAddressesAtom, {
    addresses: ["alice@linky.fit"],
    loading: false,
  });
  const screen = await render(<ProfileEditScreen />, registry);
  const field = byTestId<HTMLInputElement>(screen, "profile-edit-ln-address");
  expect(byTestId(screen, "profile-own-ln-address")).toBeNull();
  await typeInto(field, "newname@linky.fit");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1500);
  });
  expect(fetcher).not.toHaveBeenCalled();
  expect(byTestId(screen, "profile-own-ln-address-purchase")).toBeNull();
  expect(screen.textContent).toContain("on this platform");
  expect(byTestId(screen, "profile-save")).toBeNull();

  await typeInto(field, "alice@example.org");
  expect(screen.textContent).not.toContain("on this platform");
  expect(byTestId(screen, "profile-save")).not.toBeNull();
  await press(screen.querySelector('[aria-label="Restore"]'));
  expect(field?.value).toBe("alice@linky.fit");
  expect(screen.textContent).not.toContain("on this platform");
  expect(byTestId(screen, "profile-save")).not.toBeNull();
});
