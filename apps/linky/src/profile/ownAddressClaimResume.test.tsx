import {
  derivePubkey,
  encodeNpub,
  encodeNsec,
  NostrSecretKey,
  ProfileFetchResult,
  ProfileMetadata,
  ProfileUpdated,
  UnixSeconds,
} from "@linky-fit/linkstr";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { useOwnLightningAddressClaimDriver } from "@linky-fit/linky-core/react/profile/ownAddressClaim";
import {
  ownAddressClaimNudgeAtom,
  pendingOwnAddressClaimAtom,
  readPendingOwnAddressClaim,
  writePendingOwnAddressClaim,
  type PendingOwnAddressClaim,
} from "@linky-fit/linky-core/state/contacts/ownAddressClaim";
import { claimedOwnLightningAddressAtom } from "@linky-fit/linky-core/state/contacts/profiles";
import { saveCachedProfile } from "@linky-fit/linky-core/lib/profileCache";
import { toastsAtom } from "@linky-fit/linky-core/state/shell/toasts";
import {
  makeTestAppRegistry,
  memoryKvPorts,
  signedInSession,
} from "@linky-fit/linky-core/testing/appRegistry";
import { createSecretKey } from "@linky-fit/linky-core/testing/nostrKeys";
import { Exit } from "effect";
import { Atom } from "effect/reactivity";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, unmountAll } from "../../test/render";

const relays = vi.hoisted(() => ({
  fetchProfile: vi.fn(),
  publishProfile: vi.fn(),
}));
vi.mock("@linky-fit/linkstr-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@linky-fit/linkstr-react")>()),
  useLinkstrCommands: () => relays,
}));

/** The wallet's melt records for the claim's invoice, as the test sets them. */
const wallet = vi.hoisted(() => ({
  melts: new Array<{ status: string }>(),
}));
vi.mock(
  "@linky-fit/linky-core/state/linkshu/commands",
  async (importOriginal) => {
    const { Atom: TestAtom, AsyncResult } = await import("effect/reactivity");
    return {
      ...(await importOriginal<
        typeof import("@linky-fit/linky-core/state/linkshu/commands")
      >()),
      linkshuCommandsAtom: TestAtom.make(
        AsyncResult.success({
          readCashuMeltOperations: async () => wallet.melts,
        }),
      ),
    };
  },
);

const alice = NostrSecretKey.make(createSecretKey(11));
const bob = NostrSecretKey.make(createSecretKey(12));
const npubOf = (key: NostrSecretKey) => encodeNpub(derivePubkey(key));

const claiming: PendingOwnAddressClaim = {
  phase: "claiming",
  username: "alice",
  lightningAddress: "alice@linky.fit",
  paymentToken: "token-1",
  invoice: "lnbc1invoice",
};

const enabledAtom = Atom.make(true);
function Driver() {
  useOwnLightningAddressClaimDriver(useAtomValue(enabledAtom));
  return null;
}

/** npub.cash's claim endpoint answering in turn from `answers` (the last repeats), and `info` naming the identity's username. */
const serve = (answers: ReadonlyArray<[number, string?]>, ownName = "") => {
  const queue = [...answers];
  const fetcher = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(
    async (url) => {
      if (url.endsWith("/api/v1/info"))
        return Response.json({ username: ownName || null });
      const [status, message] = (queue.length > 1
        ? queue.shift()
        : queue[0]) ?? [200];
      return Response.json(
        message === undefined ? { error: false } : { error: true, message },
        { status },
      );
    },
  );
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
};
const claimCalls = (fetcher: ReturnType<typeof serve>) =>
  fetcher.mock.calls.filter(([url]) => url.endsWith("/info/username")).length;

const relayProfile = (metadata: ProfileMetadata, updatedAt = 100) =>
  Exit.succeed(
    new ProfileFetchResult({
      profile: new ProfileUpdated({
        pubkey: derivePubkey(alice),
        metadata,
        updatedAt: UnixSeconds.make(updatedAt),
      }),
      status: null,
    }),
  );

/** A start of the app as `key` on a device whose storage `ports` already holds. */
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
  await render(<Driver />, registry);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  return { registry, kv: ports.kv, toasts };
};
const wait = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

const deviceWith = (claim: PendingOwnAddressClaim, key = alice) => {
  const { ports } = memoryKvPorts();
  writePendingOwnAddressClaim(ports.kv, npubOf(key), claim);
  return ports;
};

beforeEach(() => {
  vi.useFakeTimers();
  wallet.melts = [{ status: "paid" }];
  relays.fetchProfile.mockResolvedValue(
    relayProfile(new ProfileMetadata({ name: "Alice on relays" })),
  );
  relays.publishProfile.mockResolvedValue(Exit.succeed(undefined));
});

afterEach(async () => {
  await unmountAll();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("the own address claim driver", () => {
  it("claims a payment a crash or reload cut off, at the next start, into the profile relays have now, and congratulates", async () => {
    const fetcher = serve([[200]]);
    const { registry, kv } = await start(alice, deviceWith(claiming));
    expect(claimCalls(fetcher)).toBe(1);
    expect(relays.publishProfile).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Alice on relays",
        lud16: "alice@linky.fit",
      }),
    );
    expect(readPendingOwnAddressClaim(kv, npubOf(alice))).toBeNull();
    expect(registry.get(claimedOwnLightningAddressAtom)).toBe(
      "alice@linky.fit",
    );
  });

  it.each([
    [
      "recorded failed, as after a malformed mint response",
      [{ status: "failed" }],
    ],
    ["missing from the wallet's records", []],
  ])(
    "claims a payment whose melt is %s, and deletes nothing before npub.cash set the name",
    async (_, melts) => {
      wallet.melts = melts;
      const fetcher = serve([[200]]);
      const { kv, registry } = await start(alice, deviceWith(claiming));
      expect(claimCalls(fetcher)).toBe(1);
      expect(readPendingOwnAddressClaim(kv, npubOf(alice))).toBeNull();
      expect(registry.get(claimedOwnLightningAddressAtom)).toBe(
        "alice@linky.fit",
      );
    },
  );

  it("keeps a refused claim the wallet does not show paid, with the refusal, and tells nothing yet", async () => {
    wallet.melts = [{ status: "failed" }];
    serve([[400, "This username is already taken"]]);
    const { kv, toasts } = await start(alice, deviceWith(claiming));
    expect(readPendingOwnAddressClaim(kv, npubOf(alice))).toEqual({
      ...claiming,
      refusal: "This username is already taken",
    });
    expect(toasts).toEqual([]);
  });

  it("completes while the app stays open once a melt settles and npub.cash stops answering unpaid", async () => {
    wallet.melts = [{ status: "pending" }];
    const fetcher = serve([
      [402, "Invoice unpaid..."],
      [402, "Invoice unpaid..."],
      [200],
    ]);
    const { kv } = await start(alice, deviceWith(claiming));
    expect(readPendingOwnAddressClaim(kv, npubOf(alice))).toEqual(claiming);
    wallet.melts = [{ status: "paid" }];
    await wait(2_000);
    expect(readPendingOwnAddressClaim(kv, npubOf(alice))).toEqual(claiming);
    await wait(4_000);
    expect(claimCalls(fetcher)).toBe(3);
    expect(readPendingOwnAddressClaim(kv, npubOf(alice))).toBeNull();
  });

  it("never drops a paid claim npub.cash keeps answering unpaid, as when its mint is unreachable, and completes once it recovers", async () => {
    const fetcher = serve([[402, "Invoice unpaid..."]]);
    const { kv } = await start(alice, deviceWith(claiming));
    await wait(3 * 24 * 60 * 60 * 1000);
    expect(readPendingOwnAddressClaim(kv, npubOf(alice))).toEqual(claiming);
    serve([[200]]);
    await wait(5 * 60 * 1000);
    expect(readPendingOwnAddressClaim(kv, npubOf(alice))).toBeNull();
    expect(claimCalls(fetcher)).toBeGreaterThan(5);
  });

  it("keeps a set name as named when the current profile cannot be read, and publishes once it can", async () => {
    serve([[200]]);
    relays.fetchProfile.mockResolvedValue(Exit.fail("relays down"));
    const { kv } = await start(alice, deviceWith(claiming));
    await wait(10_000);
    expect(readPendingOwnAddressClaim(kv, npubOf(alice))).toEqual({
      phase: "named",
      username: "alice",
      lightningAddress: "alice@linky.fit",
    });
    expect(relays.publishProfile).not.toHaveBeenCalled();
    relays.fetchProfile.mockResolvedValue(
      relayProfile(new ProfileMetadata({ name: "Alice on relays" })),
    );
    await wait(16_000);
    expect(relays.publishProfile).toHaveBeenCalledOnce();
    expect(readPendingOwnAddressClaim(kv, npubOf(alice))).toBeNull();
  });

  it("publishes into the device's copy when it is newer than what a lagging relay returns, keeping lud06", async () => {
    serve([[200]]);
    relays.fetchProfile.mockResolvedValue(
      relayProfile(new ProfileMetadata({ name: "Old name" }), 100),
    );
    const ports = deviceWith(claiming);
    saveCachedProfile(
      ports.kv,
      npubOf(alice),
      new ProfileMetadata({
        name: "New name",
        lud06: "lnurl1old",
        nip05: `${npubOf(alice)}@linky.fit`,
      }),
      200,
    );
    await start(alice, ports);
    expect(relays.publishProfile).toHaveBeenCalledWith(
      new ProfileMetadata({
        name: "New name",
        lud06: "lnurl1old",
        lud16: "alice@linky.fit",
        nip05: "alice@linky.fit",
      }),
    );
  });

  it("completes a claim another tab stored after this tab started, as when the buying tab was closed", async () => {
    const fetcher = serve([[200]]);
    const { ports } = memoryKvPorts();
    const elsewhere = new Set<() => void>();
    const kv = {
      ...ports.kv,
      onChangedElsewhere: (_key: string, listener: () => void) => {
        elsewhere.add(listener);
        return () => elsewhere.delete(listener);
      },
    };
    await start(alice, { ...ports, kv });
    expect(claimCalls(fetcher)).toBe(0);
    await act(async () => {
      writePendingOwnAddressClaim(kv, npubOf(alice), claiming);
      for (const listener of elsewhere) listener();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(claimCalls(fetcher)).toBe(1);
    expect(readPendingOwnAddressClaim(kv, npubOf(alice))).toBeNull();
  });

  it("does not publish when the profile on relays already names the address", async () => {
    serve([[200]]);
    relays.fetchProfile.mockResolvedValue(
      relayProfile(new ProfileMetadata({ lud16: "alice@linky.fit" })),
    );
    const { kv } = await start(
      alice,
      deviceWith({
        phase: "named",
        username: "alice",
        lightningAddress: "alice@linky.fit",
      }),
    );
    expect(relays.publishProfile).not.toHaveBeenCalled();
    expect(readPendingOwnAddressClaim(kv, npubOf(alice))).toBeNull();
  });

  it("drops a paid claim npub.cash will never complete and says the payment went through", async () => {
    serve([[400, "This username is already taken"]]);
    const { kv, toasts } = await start(alice, deviceWith(claiming));
    expect(readPendingOwnAddressClaim(kv, npubOf(alice))).toBeNull();
    expect(toasts).toEqual([
      "Your payment went through, but alice@linky.fit could not be claimed: This address is already taken. Please contact support.",
    ]);
  });

  it("runs a pass at once when nudged, as the sign-out warning's retry does", async () => {
    const fetcher = serve([[500, "Failed to update db"]]);
    const { registry } = await start(alice, deviceWith(claiming));
    expect(claimCalls(fetcher)).toBe(1);
    await act(async () => {
      registry.set(ownAddressClaimNudgeAtom, 1);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(claimCalls(fetcher)).toBe(2);
  });

  it("leaves another identity's claim alone, and does nothing while the shell is not ready", async () => {
    const fetcher = serve([[200]]);
    const ports = deviceWith(claiming);
    const { registry } = await start(bob, ports);
    expect(registry.get(pendingOwnAddressClaimAtom(npubOf(bob)))).toBeNull();
    await unmountAll();
    await start(alice, ports, false);
    expect(fetcher).not.toHaveBeenCalled();
    expect(readPendingOwnAddressClaim(ports.kv, npubOf(alice))).toEqual(
      claiming,
    );
  });
});
