import {
  derivePubkey,
  encodeNpub,
  encodeNsec,
  NostrSecretKey,
} from "@linky-fit/linkstr";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { useOwnLightningAddressClaimResume } from "@linky-fit/linky-core/react/profile/ownAddressClaim";
import {
  pendingOwnAddressClaimAtom,
  readPendingOwnAddressClaim,
  writePendingOwnAddressClaim,
  type PendingOwnAddressClaim,
} from "@linky-fit/linky-core/state/contacts/ownAddressClaim";
import { claimedOwnLightningAddressAtom } from "@linky-fit/linky-core/state/contacts/profiles";
import { toastsAtom } from "@linky-fit/linky-core/state/shell/toasts";
import {
  makeTestAppRegistry,
  memoryKvPorts,
  signedInSession,
} from "@linky-fit/linky-core/testing/appRegistry";
import { createSecretKey } from "@linky-fit/linky-core/testing/nostrKeys";
import { invoiceTimestamp } from "@linky-fit/linky-core/testing/lightningInvoice";
import { Exit } from "effect";
import { Atom } from "effect/reactivity";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "../../test/render";

const relays = vi.hoisted(() => ({ publishProfile: vi.fn() }));
vi.mock("@linky-fit/linkstr-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@linky-fit/linkstr-react")>()),
  useLinkstrCommands: () => relays,
}));

const alice = NostrSecretKey.make(createSecretKey(11));
const bob = NostrSecretKey.make(createSecretKey(12));
const npubOf = (key: NostrSecretKey) => encodeNpub(derivePubkey(key));

const claim: PendingOwnAddressClaim = {
  username: "alice",
  lightningAddress: "alice@linky.fit",
  paymentToken: "token-1",
  invoiceExpiresAtSec: invoiceTimestamp + 3600,
  claimed: false,
};

const enabledAtom = Atom.make(true);
function Resume() {
  useOwnLightningAddressClaimResume(useAtomValue(enabledAtom));
  return null;
}

/** npub.cash's claim endpoint answering `status` with `message`, or success. */
const serveClaim = (status = 200, message?: string) => {
  const fetcher = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(
    async () =>
      Response.json(
        message === undefined ? { error: false } : { error: true, message },
        { status },
      ),
  );
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
};

/** A start of the app as `key`, on a device whose storage `kv` already holds. */
const start = async (
  key: NostrSecretKey,
  ports = memoryKvPorts().ports,
  enabled = true,
) => {
  const registry = makeTestAppRegistry({
    ports,
    session: signedInSession({ nsec: encodeNsec(key) }),
  });
  registry.set(enabledAtom, enabled);
  const toasts: string[] = [];
  registry.subscribe(toastsAtom, (shown) => {
    for (const { message } of shown)
      if (!toasts.includes(message)) toasts.push(message);
  });
  await render(<Resume />, registry);
  await act(async () => {
    await vi.runAllTimersAsync();
  });
  return { registry, kv: ports.kv, toasts };
};

beforeEach(() => {
  vi.useFakeTimers({ now: invoiceTimestamp * 1000 });
  relays.publishProfile.mockResolvedValue(Exit.succeed(undefined));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("resuming a paid own address claim", () => {
  it("claims a payment a reload cut off right after the melt, at the next start, without paying, and congratulates", async () => {
    const { ports } = memoryKvPorts();
    writePendingOwnAddressClaim(ports.kv, npubOf(alice), claim);
    const fetcher = serveClaim();
    const { registry, kv } = await start(alice, ports);
    expect(fetcher).toHaveBeenCalledOnce();
    expect(JSON.parse(String(fetcher.mock.lastCall?.[1]?.body))).toEqual({
      paymentToken: "token-1",
      username: "alice",
    });
    expect(relays.publishProfile).toHaveBeenCalledWith(
      expect.objectContaining({ lud16: "alice@linky.fit" }),
    );
    expect(readPendingOwnAddressClaim(kv, npubOf(alice))).toBeNull();
    expect(registry.get(claimedOwnLightningAddressAtom)).toBe(
      "alice@linky.fit",
    );
  });

  it("keeps a claim whose melt is still settling, and completes it when the app is back in the foreground", async () => {
    const { ports } = memoryKvPorts();
    writePendingOwnAddressClaim(ports.kv, npubOf(alice), claim);
    serveClaim(402, "Invoice unpaid...");
    const { registry, kv } = await start(alice, ports);
    expect(readPendingOwnAddressClaim(kv, npubOf(alice))).toEqual(claim);
    expect(registry.get(pendingOwnAddressClaimAtom(npubOf(alice)))).toEqual(
      claim,
    );

    serveClaim();
    await act(async () => registry.set(enabledAtom, false));
    await act(async () => {
      registry.set(enabledAtom, true);
      await vi.runAllTimersAsync();
    });
    expect(readPendingOwnAddressClaim(kv, npubOf(alice))).toBeNull();
    expect(relays.publishProfile).toHaveBeenCalledOnce();
  });

  it("completes at the next start a claim npub.cash refused five times", async () => {
    const { ports } = memoryKvPorts();
    writePendingOwnAddressClaim(ports.kv, npubOf(alice), claim);
    const unpaid = serveClaim(402, "Invoice unpaid...");
    await start(alice, ports);
    expect(unpaid).toHaveBeenCalledTimes(5);
    expect(readPendingOwnAddressClaim(ports.kv, npubOf(alice))).toEqual(claim);

    serveClaim();
    const { kv } = await start(alice, ports);
    expect(readPendingOwnAddressClaim(kv, npubOf(alice))).toBeNull();
  });

  it("keeps a claimed name whose profile save failed, and saves it at the next start without asking npub.cash again", async () => {
    const { ports } = memoryKvPorts();
    writePendingOwnAddressClaim(ports.kv, npubOf(alice), claim);
    serveClaim();
    relays.publishProfile.mockResolvedValueOnce(Exit.fail("relays down"));
    await start(alice, ports);
    expect(readPendingOwnAddressClaim(ports.kv, npubOf(alice))).toEqual({
      ...claim,
      claimed: true,
    });

    const fetcher = serveClaim();
    const { kv } = await start(alice, ports);
    expect(fetcher).not.toHaveBeenCalled();
    expect(relays.publishProfile).toHaveBeenLastCalledWith(
      expect.objectContaining({ lud16: "alice@linky.fit" }),
    );
    expect(readPendingOwnAddressClaim(kv, npubOf(alice))).toBeNull();
  });

  it("never resumes another identity's claim, and leaves it for that identity", async () => {
    const { ports } = memoryKvPorts();
    writePendingOwnAddressClaim(ports.kv, npubOf(alice), claim);
    const fetcher = serveClaim();
    await start(bob, ports);
    expect(fetcher).not.toHaveBeenCalled();
    expect(relays.publishProfile).not.toHaveBeenCalled();
    expect(readPendingOwnAddressClaim(ports.kv, npubOf(alice))).toEqual(claim);
    expect(readPendingOwnAddressClaim(ports.kv, npubOf(bob))).toBeNull();
  });

  it("drops a claim npub.cash will never complete and says the payment went through", async () => {
    const { ports } = memoryKvPorts();
    writePendingOwnAddressClaim(ports.kv, npubOf(alice), claim);
    serveClaim(400, "This username is already taken");
    const { kv, toasts } = await start(alice, ports);
    expect(readPendingOwnAddressClaim(kv, npubOf(alice))).toBeNull();
    expect(toasts).toEqual([
      "Your payment went through, but alice@linky.fit could not be claimed: This address is already taken. Please contact support.",
    ]);
  });

  it("does nothing while the shell is not ready", async () => {
    const { ports } = memoryKvPorts();
    writePendingOwnAddressClaim(ports.kv, npubOf(alice), claim);
    const fetcher = serveClaim();
    await start(alice, ports, false);
    expect(fetcher).not.toHaveBeenCalled();
  });
});
