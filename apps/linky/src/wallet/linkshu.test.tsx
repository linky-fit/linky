import { parseP2pkPubkey } from "@linky-fit/linkshu";
import { encodeNpub, encodeNsec, type Pubkey } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { Effect, Exit, Option, Result } from "effect";
import { AtomRegistry } from "effect/reactivity";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  makeTestAppRegistry,
  openTestEvolu,
  signedInSession,
  testPlatformPorts,
} from "../../test/webAppRegistry";
import { INSPECTOR_REPORT_PATH } from "@linky-fit/linky-core/inspector/inspectorRows";
import { buildCashuToken } from "@linky-fit/linky-core/testing/cashuToken";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import type { SessionState } from "@linky-fit/linky-core/state/session/session";
import { sessionAtom } from "@linky-fit/linky-core/state/session/session";
import { linkshuCommandsAtom } from "@linky-fit/linky-core/state/linkshu/commands";
import {
  LinkshuNotConfigured,
  linkshuRuntimeAtom,
  linkshuSeedAtom,
} from "@linky-fit/linky-core/state/linkshu/runtime";
import { WalletOpQueue } from "@linky-fit/linky-core/state/wallet/opQueue";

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
/** The web ports with a cashu mnemonic store that records its calls. */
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

const APP_MNEMONIC =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";

const boot = async (
  session: SessionState = signedInSession({ appMnemonic: APP_MNEMONIC }),
) => {
  openLinkyStore.mockResolvedValue(makeTestLinkyStore().store);
  const registry = makeTestAppRegistry({ ports: recordingPorts(), session });
  if (session._tag === "SignedIn") await openTestEvolu(registry);
  return registry;
};

const result = <A, E>(
  registry: AtomRegistry.AtomRegistry,
  atom: Parameters<typeof AtomRegistry.getResult<A, E>>[1],
) => Effect.runPromise(AtomRegistry.getResult(registry, atom));

const commandsOf = (registry: AtomRegistry.AtomRegistry) =>
  result(registry, linkshuCommandsAtom);

/** Mint calls hang until `release`, then fail as if the mint were offline. */
const gateMints = () => {
  let release = () => {};
  const opened = new Promise<void>((resolve) => {
    release = resolve;
  });
  const fetch = vi.fn(() =>
    opened.then(() => Promise.reject(new TypeError("Failed to fetch"))),
  );
  // The dev inspector flushes its rows through fetch on a timer; keep them out of the mint count.
  vi.stubGlobal("fetch", (input: RequestInfo | URL) =>
    String(input) === INSPECTOR_REPORT_PATH
      ? Promise.resolve(new Response(null, { status: 204 }))
      : fetch(),
  );
  return { fetch, release };
};

beforeEach(() => {
  calls.order = [];
  calls.storedCashuMnemonic = null;
  localStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());

describe("linkshuSeedAtom", () => {
  it("migrates the legacy cashu state before it resolves the seed", async () => {
    const registry = await boot(signedInSession());
    await result(registry, linkshuSeedAtom);
    expect(calls.order).toEqual([
      "migrate",
      "readCashuMnemonic",
      "writeCashuMnemonic",
      "readCashuMnemonic",
    ]);
  });

  it("generates a cashu mnemonic once and never replaces it", async () => {
    const registry = await boot(signedInSession());
    const seed = await result(registry, linkshuSeedAtom);
    registry.set(sessionAtom, signedInSession({ nsec: "nsec1other" }));
    registry.refresh(linkshuRuntimeAtom);
    await result(registry, linkshuRuntimeAtom);

    expect(await result(registry, linkshuSeedAtom)).toBe(seed);
    expect(calls.order.filter((call) => call === "writeCashuMnemonic")).toEqual(
      ["writeCashuMnemonic"],
    );
  });

  it("is not configured when the session could not read the cashu mnemonic", async () => {
    const registry = await boot({
      ...signedInSession({ appMnemonic: APP_MNEMONIC }),
      degraded: true,
      cause: "bridge down",
      unreadable: new Set(["cashuMnemonic"]),
    });

    const exit = await Effect.runPromiseExit(
      AtomRegistry.getResult(registry, linkshuSeedAtom),
    );

    expect(exit).toEqual(Exit.fail(new LinkshuNotConfigured()));
    expect(calls.order).not.toContain("writeCashuMnemonic");
  });
});

describe("linkshuRuntimeAtom", () => {
  it("drops a wallet operation started while another runs", async () => {
    const registry = await boot();
    const run = Effect.runPromiseWith(
      await result(registry, linkshuRuntimeAtom),
    );
    let finish = () => {};
    const first = run(
      Effect.flatMap(WalletOpQueue, (queue) =>
        queue.runExclusive(
          Effect.promise(
            () =>
              new Promise<string>((resolve) => {
                finish = () => resolve("first");
              }),
          ),
        ),
      ),
    );
    const second = await run(
      Effect.flatMap(WalletOpQueue, (queue) =>
        queue.runExclusive(Effect.succeed("second")),
      ),
    );
    finish();

    expect(second).toEqual(Option.none());
    expect(await first).toEqual(Option.some("first"));
  });
});

describe("linkshu commands", () => {
  it("signs receives of tokens locked to the session's npub with its nostr key", async () => {
    const identity = makeIdentity();
    const lockTo = (pubkey: Pubkey) =>
      parseP2pkPubkey(encodeNpub(pubkey)) ?? "";
    const registry = await boot(
      signedInSession({
        appMnemonic: APP_MNEMONIC,
        nsec: encodeNsec(identity.secretKey),
      }),
    );
    const commands = await commandsOf(registry);
    gateMints().release();

    const unknown = await commands.receiveCashuToken(
      buildCashuToken({
        mint: "https://mint-a.test",
        lockedTo: lockTo(identity.pubkey),
      }),
      { automatic: true },
    );
    expect(unknown).toEqual(
      Result.fail({ _tag: "MintApprovalRequired", saved: true }),
    );
    const own = await commands.receiveCashuToken(
      buildCashuToken({
        mint: "https://mint-a.test",
        lockedTo: lockTo(identity.pubkey),
      }),
      { approvedMint: "https://mint-a.test" },
    );
    const other = await commands.receiveCashuToken(
      buildCashuToken({
        mint: "https://mint-b.test",
        lockedTo: lockTo(makeIdentity().pubkey),
      }),
      { approvedMint: "https://mint-b.test" },
    );

    // Signable, so it reaches the offline mint instead of failing as locked.
    expect(own).toEqual(
      Result.fail(expect.objectContaining({ _tag: "ReceiveDeferred" })),
    );
    expect(other).toEqual(
      Result.fail(expect.objectContaining({ _tag: "TokenLocked" })),
    );
  });

  it("does not re-run a finished command when the runtime rebuilds", async () => {
    const registry = await boot();
    const unmount = registry.mount(linkshuCommandsAtom);
    const commands = await commandsOf(registry);
    const mints = gateMints();
    mints.release();
    await commands.receiveCashuToken(
      buildCashuToken({ mint: "https://mint-a.test" }),
    );
    const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
    await settle();
    const mintCalls = mints.fetch.mock.calls.length;

    registry.refresh(linkshuRuntimeAtom);
    expect(await commandsOf(registry)).not.toBe(commands);
    await settle();

    expect(mints.fetch).toHaveBeenCalledTimes(mintCalls);
    unmount();
  });
});
