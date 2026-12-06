import {
  derivePubkey,
  encodeNpub,
  encodeNsec,
  NostrSecretKey,
} from "@linky-fit/linkstr";
import { useOwnLightningAddressClaimDriver } from "@linky-fit/linky-core/react/profile/ownAddressClaim";
import { writePendingOwnAddressClaim } from "@linky-fit/linky-core/state/contacts/ownAddressClaim";
import {
  makeTestAppRegistry,
  memoryKvPorts,
  signedInSession,
} from "@linky-fit/linky-core/testing/appRegistry";
import { createSecretKey } from "@linky-fit/linky-core/testing/nostrKeys";
import { formatShortNpub } from "@linky-fit/linky-core/utils/formatting";
import { afterEach, describe, expect, it, vi } from "vitest";
import { byTestId, press } from "../../test/dom";
import { render, unmountAll } from "../../test/render";
import { SignOutRow } from "./SignOutRow";

const signOut = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("../signOut", () => ({ signOut }));

const secretKey = NostrSecretKey.make(createSecretKey(9));
const npub = encodeNpub(derivePubkey(secretKey));
const otherNpub = encodeNpub(
  derivePubkey(NostrSecretKey.make(createSecretKey(10))),
);

/** The shell's driver; npub.cash never answers here, so the claim stays pending. */
function ClaimDriver() {
  useOwnLightningAddressClaimDriver(true);
  return null;
}

const claimOf = (username: string) => ({
  phase: "claiming" as const,
  username,
  lightningAddress: `${username}@linky.fit`,
  paymentToken: "token-1",
  invoice: "lnbc1",
});

/** Opens the logout confirmation on a device holding pending claims for `claimants` (npubs). */
const mount = async (
  claimants: ReadonlyArray<string>,
  evoluConnected = true,
) => {
  const { ports } = memoryKvPorts();
  for (const [index, claimant] of claimants.entries())
    writePendingOwnAddressClaim(ports.kv, claimant, claimOf(`name${index}`));
  const fetcher = vi.fn(async () => new Response("down", { status: 503 }));
  vi.stubGlobal("fetch", fetcher);
  const registry = makeTestAppRegistry({
    ports,
    session: signedInSession({ nsec: encodeNsec(secretKey) }),
  });
  const container = await render(
    <>
      <SignOutRow evoluConnected={evoluConnected} onBackUpKeys={null} />
      <ClaimDriver />
    </>,
    registry,
  );
  await press(byTestId(container, "logout"));
  return { fetcher };
};

afterEach(async () => {
  await unmountAll();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("signing out", () => {
  it("warns that a pending paid address claim is lost, and logs out only when confirmed", async () => {
    await mount([npub]);
    expect(document.body.textContent).toContain(
      `A paid linky.fit address (name0@linky.fit) is still being claimed for ${formatShortNpub(npub)}. Logging out now loses it.`,
    );
    expect(signOut).not.toHaveBeenCalled();
    await press(byTestId(document.body, "logout-confirm"));
    expect(signOut).toHaveBeenCalledOnce();
  });

  it("keeps the unsynced warning after a pending claim's warning", async () => {
    await mount([npub], false);
    const text = document.body.textContent ?? "";
    const claimAt = text.indexOf("Logging out now loses it.");
    const unsyncedAt = text.indexOf(
      "Logging out deletes changes and funds that haven't reached a server.",
    );
    expect(claimAt).toBeGreaterThanOrEqual(0);
    expect(unsyncedAt).toBeGreaterThan(claimAt);
  });

  it("tries the pending claim again from the warning", async () => {
    const { fetcher } = await mount([npub]);
    const before = fetcher.mock.calls.length;
    await press(byTestId(document.body, "logout-retry-address-claim"));
    await vi.waitFor(() =>
      expect(fetcher.mock.calls.length).toBeGreaterThan(before),
    );
    expect(signOut).not.toHaveBeenCalled();
  });

  it("offers no retry without a pending claim", async () => {
    await mount([]);
    expect(document.body.textContent).not.toContain("still being claimed");
    expect(byTestId(document.body, "logout-retry-address-claim")).toBeNull();
  });

  it("warns about another identity's pending claim on this device, naming that identity, without a retry", async () => {
    await mount([otherNpub]);
    expect(document.body.textContent).toContain(
      `A paid linky.fit address (name0@linky.fit) is still being claimed for ${formatShortNpub(otherNpub)}.`,
    );
    expect(byTestId(document.body, "logout-retry-address-claim")).toBeNull();
  });
});
