import { NewProof, parseP2pkPubkey } from "@linky-fit/linkshu";
import { encodeNpub, encodeNsec, type Pubkey } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { INSPECTOR_REPORT_PATH } from "@linky-fit/linky-core/inspector/inspectorRows";
import { linkshuCommandsAtom } from "@linky-fit/linky-core/state/linkshu/commands";
import {
  LinkshuNotConfigured,
  linkshuRuntimeAtom,
  linkshuSeedAtom,
} from "@linky-fit/linky-core/state/linkshu/runtime";
import {
  sessionAtom,
  type SessionState,
} from "@linky-fit/linky-core/state/session/session";
import { walletRepositoryAtom } from "@linky-fit/linky-core/state/session/store";
import { WalletOpQueue } from "@linky-fit/linky-core/state/wallet/opQueue";
import { paymentsCommandsAtom } from "@linky-fit/linky-core/state/wallet/payments";
import { buildCashuToken } from "@linky-fit/linky-core/testing/cashuToken";
import { makeLightningInvoice } from "@linky-fit/linky-core/testing/lightningInvoice";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import { Effect, Exit, Option, Result, Schema } from "effect";
import { AtomRegistry } from "effect/reactivity";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  makeTestAppRegistry,
  openTestEvolu,
  signedInSession,
  testPlatformPorts,
} from "../../test/webAppRegistry";

const openLinkyStore = vi.hoisted(() => vi.fn());
vi.mock("@linky-fit/linksync/evolu", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@linky-fit/linksync/evolu")>()),
  openLinkyEvolu: () => Promise.resolve({}),
  openLinkyStore,
}));

const calls = vi.hoisted(
  (): { order: string[]; storedCashuMnemonic: string | null } => ({
    order: [],
    storedCashuMnemonic: null,
  }),
);
vi.mock("../platform/linkshuStorageMigration.web", () => ({
  migrateLegacyCashuLocalState: () => calls.order.push("migrate"),
}));

const APP_MNEMONIC =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const MINT = "https://mint-a.test";

const recordingPorts = () => {
  const ports = testPlatformPorts();
  return testPlatformPorts({
    secrets: {
      ...ports.secrets,
      readCashuMnemonic: () => {
        calls.order.push("readCashuMnemonic");
        return Promise.resolve(calls.storedCashuMnemonic);
      },
      writeCashuMnemonic: (mnemonic: string) => {
        calls.order.push("writeCashuMnemonic");
        calls.storedCashuMnemonic = mnemonic;
        return Promise.resolve();
      },
    },
  });
};

const boot = async (
  session: SessionState = signedInSession({ appMnemonic: APP_MNEMONIC }),
) => {
  openLinkyStore.mockResolvedValue(makeTestLinkyStore().store);
  const registry = makeTestAppRegistry({ ports: recordingPorts(), session });
  if (session._tag === "SignedIn") await openTestEvolu(registry);
  return registry;
};

const get = <A, E>(
  registry: AtomRegistry.AtomRegistry,
  atom: Parameters<typeof AtomRegistry.getResult<A, E>>[1],
) => Effect.runPromise(AtomRegistry.getResult(registry, atom));

const gateMints = () => {
  let release = () => {};
  const opened = new Promise<void>((r) => {
    release = r;
  });
  const mintFetch = vi.fn<(input: RequestInfo | URL) => Promise<Response>>(() =>
    opened.then(() => Promise.reject(new TypeError("Failed to fetch"))),
  );
  vi.stubGlobal("fetch", (input: RequestInfo | URL) =>
    String(input) === INSPECTOR_REPORT_PATH
      ? Promise.resolve(new Response(null, { status: 204 }))
      : mintFetch(input),
  );
  return { fetch: mintFetch, release };
};

beforeEach(() => {
  calls.order = [];
  calls.storedCashuMnemonic = null;
  localStorage.clear();
  vi.stubGlobal("__APP_VERSION__", "test");
});
afterEach(() => vi.unstubAllGlobals());

describe("linkshu runtime & commands", () => {
  it("migrates before resolving seed, generates mnemonic once, and fails on unreadable mnemonic", async () => {
    const registry = await boot(signedInSession());
    const seed = await get(registry, linkshuSeedAtom);
    expect(calls.order).toEqual([
      "migrate",
      "readCashuMnemonic",
      "writeCashuMnemonic",
      "readCashuMnemonic",
    ]);

    registry.set(sessionAtom, signedInSession({ nsec: "nsec1other" }));
    registry.refresh(linkshuRuntimeAtom);
    await get(registry, linkshuRuntimeAtom);
    expect(await get(registry, linkshuSeedAtom)).toBe(seed);
    expect(calls.order.filter((c) => c === "writeCashuMnemonic")).toEqual([
      "writeCashuMnemonic",
    ]);

    calls.order = [];
    const degraded = await boot({
      ...signedInSession({ appMnemonic: APP_MNEMONIC }),
      degraded: true,
      cause: "bridge down",
      unreadable: new Set(["cashuMnemonic"]),
    });
    expect(
      await Effect.runPromiseExit(
        AtomRegistry.getResult(degraded, linkshuSeedAtom),
      ),
    ).toEqual(Exit.fail(new LinkshuNotConfigured()));
    expect(calls.order).not.toContain("writeCashuMnemonic");
  });

  it("drops a concurrent wallet operation via WalletOpQueue", async () => {
    const run = Effect.runPromiseWith(
      await get(await boot(), linkshuRuntimeAtom),
    );
    let finish = () => {};
    const first = run(
      Effect.flatMap(WalletOpQueue, (q) =>
        q.runExclusive(
          Effect.promise(
            () =>
              new Promise<string>((r) => {
                finish = () => r("first");
              }),
          ),
        ),
      ),
    );
    const second = await run(
      Effect.flatMap(WalletOpQueue, (q) =>
        q.runExclusive(Effect.succeed("second")),
      ),
    );
    finish();
    expect(second).toEqual(Option.none());
    expect(await first).toEqual(Option.some("first"));
  });

  it("signs P2PK receives for session npub only and does not re-run finished commands on runtime rebuild", async () => {
    const id = makeIdentity();
    const lockTo = (pk: Pubkey) => parseP2pkPubkey(encodeNpub(pk)) ?? "";
    const registry = await boot(
      signedInSession({
        appMnemonic: APP_MNEMONIC,
        nsec: encodeNsec(id.secretKey),
      }),
    );
    const unmountLinkshu = registry.mount(linkshuCommandsAtom);
    const unmountPay = registry.mount(paymentsCommandsAtom);
    const wallet = await get(registry, walletRepositoryAtom);
    await Effect.runPromise(
      wallet.proofs.write({
        insert: [
          Schema.decodeUnknownSync(NewProof)({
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
    const cmds = await get(registry, linkshuCommandsAtom);
    const payCmds = await get(registry, paymentsCommandsAtom);
    const mints = gateMints();
    mints.release();

    const own = await cmds.receiveCashuToken(
      buildCashuToken({ mint: MINT, lockedTo: lockTo(id.pubkey) }),
    );
    const other = await cmds.receiveCashuToken(
      buildCashuToken({
        mint: "https://mint-b.test",
        lockedTo: lockTo(makeIdentity().pubkey),
      }),
    );
    expect(own).toEqual(
      Result.fail(expect.objectContaining({ _tag: "ReceiveDeferred" })),
    );
    expect(other).toEqual(
      Result.fail(expect.objectContaining({ _tag: "TokenLocked" })),
    );

    await payCmds.payLightningInvoice(makeLightningInvoice("1u"));
    const settle = () => new Promise((r) => setTimeout(r, 20));
    await settle();
    const mintCalls = mints.fetch.mock.calls.length;

    registry.refresh(linkshuRuntimeAtom);
    expect(await get(registry, linkshuCommandsAtom)).not.toBe(cmds);
    expect(await get(registry, paymentsCommandsAtom)).not.toBe(payCmds);
    await settle();
    expect(mints.fetch).toHaveBeenCalledTimes(mintCalls);
    unmountLinkshu();
    unmountPay();
  });
});
