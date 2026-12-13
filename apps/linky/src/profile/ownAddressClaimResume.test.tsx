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
  readPendingOwnAddressClaim,
  writePendingOwnAddressClaim,
  type PendingOwnAddressClaim,
} from "@linky-fit/linky-core/state/contacts/ownAddressClaim";
import { claimedOwnLightningAddressAtom } from "@linky-fit/linky-core/state/contacts/profiles";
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
vi.mock("@linky-fit/linkstr-react", async (orig) => ({
  ...(await orig<typeof import("@linky-fit/linkstr-react")>()),
  useLinkstrCommands: () => relays,
}));
const wallet = vi.hoisted(() => ({ melts: new Array<{ status: string }>() }));
vi.mock("@linky-fit/linky-core/state/linkshu/commands", async (orig) => {
  const { Atom: TestAtom, AsyncResult } = await import("effect/reactivity");
  return {
    ...(await orig<
      typeof import("@linky-fit/linky-core/state/linkshu/commands")
    >()),
    linkshuCommandsAtom: TestAtom.make(
      AsyncResult.success({
        readCashuMeltOperations: async () => wallet.melts,
      }),
    ),
  };
});

const alice = NostrSecretKey.make(createSecretKey(11));
const aliceNpub = encodeNpub(derivePubkey(alice));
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

const serve = (answers: ReadonlyArray<[number, string?]>) => {
  const q = [...answers];
  const fn = vi.fn<(url: string) => Promise<Response>>(async (url) => {
    if (url.endsWith("/api/v1/info")) return Response.json({ username: null });
    const [status, message] = (q.length > 1 ? q.shift() : q[0]) ?? [200];
    return Response.json(
      message === undefined ? { error: false } : { error: true, message },
      { status },
    );
  });
  vi.stubGlobal("fetch", fn);
  return fn;
};

const start = async (claim: PendingOwnAddressClaim) => {
  const { ports } = memoryKvPorts();
  writePendingOwnAddressClaim(ports.kv, aliceNpub, claim);
  const registry = makeTestAppRegistry({
    ports,
    session: signedInSession({ nsec: encodeNsec(alice) }),
  });
  await render(<Driver />, registry);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  return { registry, kv: ports.kv };
};

beforeEach(() => {
  vi.useFakeTimers();
  wallet.melts = [{ status: "paid" }];
  relays.fetchProfile.mockResolvedValue(
    Exit.succeed(
      new ProfileFetchResult({
        profile: new ProfileUpdated({
          pubkey: derivePubkey(alice),
          metadata: new ProfileMetadata({ name: "Alice on relays" }),
          updatedAt: UnixSeconds.make(100),
        }),
        status: null,
      }),
    ),
  );
  relays.publishProfile.mockResolvedValue(Exit.succeed(undefined));
});

afterEach(async () => {
  await unmountAll();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("own address claim driver", () => {
  it("resumes an interrupted claim into the current relay profile and congratulates", async () => {
    const fetcher = serve([[200]]);
    const { registry, kv } = await start(claiming);
    expect(
      fetcher.mock.calls.filter(([u]) => u.endsWith("/info/username")),
    ).toHaveLength(1);
    expect(relays.publishProfile).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Alice on relays",
        lud16: "alice@linky.fit",
      }),
    );
    expect(readPendingOwnAddressClaim(kv, aliceNpub)).toBeNull();
    expect(registry.get(claimedOwnLightningAddressAtom)).toBe(
      "alice@linky.fit",
    );
  });

  it("never drops a paid claim when npub.cash answers 402 unpaid and finishes once it recovers", async () => {
    const fetcher = serve([[402, "Invoice unpaid..."]]);
    const { kv } = await start(claiming);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
    });
    expect(readPendingOwnAddressClaim(kv, aliceNpub)).toEqual(claiming);
    serve([[200]]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
    });
    expect(readPendingOwnAddressClaim(kv, aliceNpub)).toBeNull();
    expect(
      fetcher.mock.calls.filter(([u]) => u.endsWith("/info/username")).length,
    ).toBeGreaterThan(5);
  });
});
