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
const mount = async (claimants: ReadonlyArray<string>) => {
  const { ports } = memoryKvPorts();
  for (const [index, claimant] of claimants.entries())
    writePendingOwnAddressClaim(ports.kv, claimant, claimOf(`name${index}`));
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("down", { status: 503 })),
  );
  const registry = makeTestAppRegistry({
    ports,
    session: signedInSession({ nsec: encodeNsec(secretKey) }),
  });
  const container = await render(
    <>
      <SignOutRow evoluConnected onBackUpKeys={null} />
      <ClaimDriver />
    </>,
    registry,
  );
  await press(byTestId(container, "logout"));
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
});
