import * as Lstr from "@linky-fit/linkstr";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { useOwnLightningAddressClaimDriver } from "@linky-fit/linky-core/react/profile";
import * as SCon from "@linky-fit/linky-core/state/contacts";
import * as T from "@linky-fit/linky-core/testing/index";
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
vi.mock("@linky-fit/linky-core/state/linkshu", async (orig) => {
  const { Atom: TestAtom, AsyncResult } = await import("effect/reactivity");
  const cmds = { readCashuMeltOperations: async () => wallet.melts };
  return {
    ...(await orig<typeof import("@linky-fit/linky-core/state/linkshu")>()),
    linkshuCommandsAtom: TestAtom.make(AsyncResult.success(cmds)),
  };
});
const alice = Lstr.NostrSecretKey.make(T.createSecretKey(11));
const aliceNpub = Lstr.encodeNpub(Lstr.derivePubkey(alice));
const claiming: SCon.PendingOwnAddressClaim = {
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
const tick = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
const serve = (answers: ReadonlyArray<[number, string?]>) => {
  const q = [...answers];
  const fn = vi.fn<(url: string) => Promise<Response>>(async (url) => {
    if (url.endsWith("/api/v1/info")) return Response.json({ username: null });
    const [status, message] = (q.length > 1 ? q.shift() : q[0]) ?? [200];
    const body =
      message === undefined ? { error: false } : { error: true, message };
    return Response.json(body, { status });
  });
  vi.stubGlobal("fetch", fn);
  return fn;
};
const start = async (claim: SCon.PendingOwnAddressClaim) => {
  const { ports } = T.memoryKvPorts();
  SCon.writePendingOwnAddressClaim(ports.kv, aliceNpub, claim);
  const registry = T.makeTestAppRegistry({
    ports,
    session: T.signedInSession({ nsec: Lstr.encodeNsec(alice) }),
  });
  await render(<Driver />, registry);
  await tick(0);
  return { registry, kv: ports.kv };
};
const usernameCalls = (fn: ReturnType<typeof serve>) =>
  fn.mock.calls.filter(([u]) => u.endsWith("/info/username"));

beforeEach(() => {
  vi.useFakeTimers();
  wallet.melts = [{ status: "paid" }];
  const profile = new Lstr.ProfileUpdated({
    pubkey: Lstr.derivePubkey(alice),
    metadata: new Lstr.ProfileMetadata({ name: "Alice on relays" }),
    updatedAt: Lstr.UnixSeconds.make(100),
  });
  relays.fetchProfile.mockResolvedValue(
    Exit.succeed(new Lstr.ProfileFetchResult({ profile, status: null })),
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
    expect(usernameCalls(fetcher)).toHaveLength(1);
    expect(relays.publishProfile).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Alice on relays",
        lud16: "alice@linky.fit",
      }),
    );
    expect(SCon.readPendingOwnAddressClaim(kv, aliceNpub)).toBeNull();
    expect(registry.get(SCon.claimedOwnLightningAddressAtom)).toBe(
      "alice@linky.fit",
    );
  });
  it("never drops a paid claim when npub.cash answers 402 unpaid and finishes once it recovers", async () => {
    const fetcher = serve([[402, "Invoice unpaid..."]]);
    const { kv } = await start(claiming);
    await tick(60 * 60 * 1000);
    expect(SCon.readPendingOwnAddressClaim(kv, aliceNpub)).toEqual(claiming);
    serve([[200]]);
    await tick(5 * 60 * 1000);
    expect(SCon.readPendingOwnAddressClaim(kv, aliceNpub)).toBeNull();
    expect(usernameCalls(fetcher).length).toBeGreaterThan(5);
  });
});
