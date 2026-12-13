import * as LSH from "@linky-fit/linkshu";
import * as LS from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { INSPECTOR_REPORT_PATH } from "@linky-fit/linky-core/inspector";
import * as LK from "@linky-fit/linky-core/state/linkshu";
import * as Sess from "@linky-fit/linky-core/state/session";
import * as SW from "@linky-fit/linky-core/state/wallet";
import * as T from "@linky-fit/linky-core/testing/index";
import { Effect, Exit, Option, Result, Schema } from "effect";
import { AtomRegistry } from "effect/reactivity";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as WebAp from "../../test/webAppRegistry";
const openLinkyStore = vi.hoisted(() => vi.fn());
vi.mock("@linky-fit/linksync/evolu", async (orig) => ({
  ...(await orig<typeof import("@linky-fit/linksync/evolu")>()),
  openLinkyEvolu: () => Promise.resolve({}),
  openLinkyStore,
}));
const calls = vi.hoisted((): { order: string[]; stored: string | null } => ({
  order: [],
  stored: null,
}));
vi.mock("../platform/browserStorage.web", async (orig) => ({
  ...(await orig<typeof import("../platform/browserStorage.web")>()),
  migrateLegacyCashuLocalState: () => calls.order.push("migrate"),
}));
const APP_MNEMONIC =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const MINT = "https://mint-a.test";
const boot = async (
  session: Sess.SessionState = WebAp.signedInSession({
    appMnemonic: APP_MNEMONIC,
  }),
) => {
  openLinkyStore.mockResolvedValue(T.makeTestLinkyStore().store);
  const p = WebAp.testPlatformPorts();
  const reg = WebAp.makeTestAppRegistry({
    ports: WebAp.testPlatformPorts({
      secrets: {
        ...p.secrets,
        readCashuMnemonic: () => (
          calls.order.push("readCashuMnemonic"),
          Promise.resolve(calls.stored)
        ),
        writeCashuMnemonic: (m: string) => (
          calls.order.push("writeCashuMnemonic"),
          (calls.stored = m),
          Promise.resolve()
        ),
      },
    }),
    session,
  });
  if (session._tag === "SignedIn") await WebAp.openTestEvolu(reg);
  return reg;
};
const get = <A, E>(
  reg: AtomRegistry.AtomRegistry,
  atom: Parameters<typeof AtomRegistry.getResult<A, E>>[1],
) => Effect.runPromise(AtomRegistry.getResult(reg, atom));
beforeEach(
  () => (
    (calls.order = []),
    (calls.stored = null),
    localStorage.clear(),
    vi.stubGlobal("__APP_VERSION__", "test")
  ),
);
afterEach(() => vi.unstubAllGlobals());
describe("linkshu runtime & commands", () => {
  it("migrates before resolving seed, generates mnemonic once, and fails on unreadable mnemonic", async () => {
    const reg = await boot(WebAp.signedInSession());
    const seed = await get(reg, LK.linkshuSeedAtom);
    expect(calls.order).toEqual([
      "migrate",
      "readCashuMnemonic",
      "writeCashuMnemonic",
      "readCashuMnemonic",
    ]);
    reg.set(Sess.sessionAtom, WebAp.signedInSession({ nsec: "nsec1other" }));
    reg.refresh(LK.linkshuRuntimeAtom);
    await get(reg, LK.linkshuRuntimeAtom);
    expect(await get(reg, LK.linkshuSeedAtom)).toBe(seed);
    expect(calls.order.filter((c) => c === "writeCashuMnemonic")).toEqual([
      "writeCashuMnemonic",
    ]);
    calls.order = [];
    const degraded = await boot({
      ...WebAp.signedInSession({ appMnemonic: APP_MNEMONIC }),
      degraded: true,
      cause: "bridge down",
      unreadable: new Set(["cashuMnemonic"]),
    });
    expect(
      await Effect.runPromiseExit(
        AtomRegistry.getResult(degraded, LK.linkshuSeedAtom),
      ),
    ).toEqual(Exit.fail(new LK.LinkshuNotConfigured()));
    expect(calls.order).not.toContain("writeCashuMnemonic");
  });
  it("drops a concurrent wallet operation via WalletOpQueue", async () => {
    const run = Effect.runPromiseWith(
      await get(await boot(), LK.linkshuRuntimeAtom),
    );
    let finish = () => {};
    const first = run(
      Effect.flatMap(SW.WalletOpQueue, (q) =>
        q.runExclusive(
          Effect.promise(
            () => new Promise<string>((r) => (finish = () => r("first"))),
          ),
        ),
      ),
    );
    const second = await run(
      Effect.flatMap(SW.WalletOpQueue, (q) =>
        q.runExclusive(Effect.succeed("second")),
      ),
    );
    finish();
    expect([second, await first]).toEqual([
      Option.none(),
      Option.some("first"),
    ]);
  });
  it("signs P2PK receives for session npub only and does not re-run finished commands on runtime rebuild", async () => {
    const id = makeIdentity();
    const lockTo = (pk: LS.Pubkey) =>
      LSH.parseP2pkPubkey(LS.encodeNpub(pk)) ?? "";
    const reg = await boot(
      WebAp.signedInSession({
        appMnemonic: APP_MNEMONIC,
        nsec: LS.encodeNsec(id.secretKey),
      }),
    );
    const u1 = reg.mount(LK.linkshuCommandsAtom);
    const u2 = reg.mount(SW.paymentsCommandsAtom);
    const wallet = await get(reg, Sess.walletRepositoryAtom);
    await Effect.runPromise(
      wallet.proofs.write({
        insert: [
          Schema.decodeUnknownSync(LSH.NewProof)({
            mint: MINT,
            unit: "sat",
            keysetId: "00ab",
            amount: 128,
            secret: "secret-128",
            C: "02ab",
            dleq: null,
            state: "available",
            operationId: null,
          }),
        ],
      }),
    );
    const cmds = await get(reg, LK.linkshuCommandsAtom);
    const payCmds = await get(reg, SW.paymentsCommandsAtom);
    const mintFetch = vi.fn<(i: RequestInfo | URL) => Promise<Response>>(() =>
      Promise.reject(new TypeError("Failed to fetch")),
    );
    vi.stubGlobal("fetch", (i: RequestInfo | URL) =>
      String(i) === INSPECTOR_REPORT_PATH
        ? Promise.resolve(new Response(null, { status: 204 }))
        : mintFetch(i),
    );
    expect(
      await cmds.receiveCashuToken(
        T.buildCashuToken({ mint: MINT, lockedTo: lockTo(id.pubkey) }),
      ),
    ).toEqual(
      Result.fail(expect.objectContaining({ _tag: "ReceiveDeferred" })),
    );
    expect(
      await cmds.receiveCashuToken(
        T.buildCashuToken({
          mint: "https://mint-b.test",
          lockedTo: lockTo(makeIdentity().pubkey),
        }),
      ),
    ).toEqual(Result.fail(expect.objectContaining({ _tag: "TokenLocked" })));
    await payCmds.payLightningInvoice(T.makeLightningInvoice("1u"));
    const settle = () => new Promise((r) => setTimeout(r, 20));
    await settle();
    const mintCalls = mintFetch.mock.calls.length;
    reg.refresh(LK.linkshuRuntimeAtom);
    expect(await get(reg, LK.linkshuCommandsAtom)).not.toBe(cmds);
    expect(await get(reg, SW.paymentsCommandsAtom)).not.toBe(payCmds);
    await settle();
    expect(mintFetch).toHaveBeenCalledTimes(mintCalls);
    u1();
    u2();
  });
});
