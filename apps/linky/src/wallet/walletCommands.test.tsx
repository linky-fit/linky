import { NewProof } from "@linky-fit/linkshu";
import { Effect, Schema } from "effect";
import { AtomRegistry } from "effect/reactivity";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  makeTestAppRegistry,
  openTestEvolu,
  signedInSession,
} from "../../test/webAppRegistry";
import { makeLightningInvoice } from "@linky-fit/linky-core/testing/lightningInvoice";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import { linkshuRuntimeAtom } from "@linky-fit/linky-core/state/linkshu/runtime";
import { walletRepositoryAtom } from "@linky-fit/linky-core/state/session/store";
import { paymentsCommandsAtom } from "@linky-fit/linky-core/state/wallet/payments";

const openLinkyStore = vi.hoisted(() => vi.fn());
vi.mock("@linky-fit/linksync/evolu", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@linky-fit/linksync/evolu")>()),
  openLinkyEvolu: () => Promise.resolve({}),
  openLinkyStore,
}));
vi.mock("../platform/linkshuStorageMigration.web", () => ({
  migrateLegacyCashuLocalState: () => {},
}));

const APP_MNEMONIC =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const MINT = "https://mint-a.test";

const result = <A, E>(
  registry: AtomRegistry.AtomRegistry,
  atom: Parameters<typeof AtomRegistry.getResult<A, E>>[1],
) => Effect.runPromise(AtomRegistry.getResult(registry, atom));

/** A wallet holding 128 sat at one mint, the session signed in. */
const boot = async () => {
  openLinkyStore.mockResolvedValue(makeTestLinkyStore().store);
  const registry = makeTestAppRegistry({
    session: signedInSession({ appMnemonic: APP_MNEMONIC }),
  });
  await openTestEvolu(registry);
  const wallet = await result(registry, walletRepositoryAtom);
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
  return registry;
};

/** Mint calls hang until `release`, then fail as if the mint were offline. */
const gateMints = () => {
  let release = () => {};
  const opened = new Promise<void>((resolve) => {
    release = resolve;
  });
  const fetch = vi.fn<(input: RequestInfo | URL) => Promise<Response>>(() =>
    opened.then(() => Promise.reject(new TypeError("Failed to fetch"))),
  );
  vi.stubGlobal("fetch", fetch);
  const mintCalls = () =>
    fetch.mock.calls.filter(([input]) => String(input).startsWith(MINT)).length;
  return { fetch, mintCalls, release };
};

const invoice = makeLightningInvoice("1u");

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("__APP_VERSION__", "test");
});
afterEach(() => vi.unstubAllGlobals());

describe("wallet payment commands", () => {
  it("does not re-run a finished payment when the linkshu runtime rebuilds", async () => {
    const registry = await boot();
    const unmount = registry.mount(paymentsCommandsAtom);
    const commands = await result(registry, paymentsCommandsAtom);
    const mints = gateMints();
    mints.release();
    await commands.payLightningInvoice(invoice);
    const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
    await settle();
    const mintCalls = mints.mintCalls();

    registry.refresh(linkshuRuntimeAtom);
    expect(await result(registry, paymentsCommandsAtom)).not.toBe(commands);
    await settle();

    expect(mints.mintCalls()).toBe(mintCalls);
    unmount();
  });
});
