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

const mount = async (pendingClaim: boolean) => {
  const { ports } = memoryKvPorts();
  if (pendingClaim)
    writePendingOwnAddressClaim(ports.kv, npub, {
      phase: "claiming",
      username: "alice",
      lightningAddress: "alice@linky.fit",
      paymentToken: "token-1",
      invoice: "lnbc1",
    });
  const fetcher = vi.fn(async () => new Response("down", { status: 503 }));
  vi.stubGlobal("fetch", fetcher);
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
  return { fetcher };
};

afterEach(async () => {
  await unmountAll();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("signing out", () => {
  it("warns that a pending paid address claim is lost, and logs out only when confirmed", async () => {
    await mount(true);
    expect(document.body.textContent).toContain(
      "A paid linky.fit address (alice@linky.fit) is still being claimed. Logging out now loses it.",
    );
    expect(signOut).not.toHaveBeenCalled();
    await press(byTestId(document.body, "logout-confirm"));
    expect(signOut).toHaveBeenCalledOnce();
  });

  it("tries the pending claim again from the warning", async () => {
    const { fetcher } = await mount(true);
    const before = fetcher.mock.calls.length;
    await press(byTestId(document.body, "logout-retry-address-claim"));
    await vi.waitFor(() =>
      expect(fetcher.mock.calls.length).toBeGreaterThan(before),
    );
    expect(signOut).not.toHaveBeenCalled();
  });

  it("offers no retry without a pending claim", async () => {
    await mount(false);
    expect(document.body.textContent).not.toContain("still being claimed");
    expect(byTestId(document.body, "logout-retry-address-claim")).toBeNull();
  });
});
