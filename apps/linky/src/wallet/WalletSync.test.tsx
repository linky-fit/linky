import { StoredOperation } from "@linky-fit/linkshu";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import { Schema } from "effect";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeOnlineRegistry } from "../../test/networkReady";
import { render } from "../../test/render";
import { openTestEvolu } from "../../test/webAppRegistry";
import { WalletSync } from "./WalletSync";

const openLinkyStore = vi.hoisted(() => vi.fn());
vi.mock("@linky-fit/linksync/evolu", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@linky-fit/linksync/evolu")>()),
  openLinkyEvolu: vi.fn(async () => ({})),
  openLinkyStore,
}));

/** The wallet runtime's resumers, each answering that nothing was left to resume. */
const commands = vi.hoisted(() => ({
  resumeDeferredCashuReceives: vi.fn(async () => []),
  resumePendingCashuMelts: vi.fn(async () => []),
}));
vi.mock("./useLinkshuCommands", () => ({ useLinkshuCommands: () => commands }));

/** The wallet's operations as the test sets them; the rest of the inventory is the store's. */
const wallet = vi.hoisted(
  (): { operations: ReadonlyArray<StoredOperation> | null } => ({
    operations: null,
  }),
);
vi.mock(
  "@linky-fit/linky-core/react/wallet/useWalletInventory",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("@linky-fit/linky-core/react/wallet/useWalletInventory")
      >();
    return {
      ...actual,
      useWalletInventory: () => {
        const inventory = actual.useWalletInventory();
        return wallet.operations === null
          ? inventory
          : { ...inventory, operations: wallet.operations };
      },
    };
  },
);

const pendingMelt = Schema.decodeUnknownSync(StoredOperation)({
  id: "melt-1",
  kind: "melt",
  status: "pending",
  mint: "https://mint.example",
  unit: "sat",
  keysetId: null,
  amount: 40,
  feeReserve: 2,
  inputsTotal: 43,
  quoteId: "quote-1",
  invoice: null,
  sourceMint: null,
  counter: null,
  locked: null,
  expiresAt: null,
  createdAt: 1_700_000_000,
  tokenText: null,
  error: null,
});

const pendingDeferredReceive = Schema.decodeUnknownSync(StoredOperation)({
  ...Schema.encodeSync(StoredOperation)(pendingMelt),
  id: "deferred-1",
  kind: "deferredReceive",
  feeReserve: null,
  inputsTotal: null,
  quoteId: null,
});

let visibility: DocumentVisibilityState = "visible";

/** Moves the app to the background or back, which the page's visibility tells React Native's AppState. */
const setVisibility = (next: DocumentVisibilityState) =>
  act(async () => {
    visibility = next;
    document.dispatchEvent(new Event("visibilitychange"));
  });

/** Lets `useNetworkReady` take its next 3 s look at the device and the resumers it starts settle. */
const pollNetwork = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(3_000);
  });

const resumes = () => [
  commands.resumeDeferredCashuReceives.mock.calls.length,
  commands.resumePendingCashuMelts.mock.calls.length,
];

const mount = async () => {
  const device = makeOnlineRegistry();
  device.setOnline(false);
  openLinkyStore.mockResolvedValue(makeTestLinkyStore().store);
  await openTestEvolu(device.registry);
  vi.useFakeTimers();
  await render(<WalletSync />, device.registry);
  await pollNetwork();
  return device;
};

beforeEach(() => {
  visibility = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(
    () => visibility,
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new Error("offline");
    }),
  );
  commands.resumeDeferredCashuReceives.mockClear();
  commands.resumePendingCashuMelts.mockClear();
  wallet.operations = null;
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("WalletSync", () => {
  it("resumes deferred receives and interrupted melts once the device is online, and again each time it comes back", async () => {
    const device = await mount();
    expect(resumes()).toEqual([0, 0]);

    device.setOnline(true);
    await pollNetwork();
    expect(resumes()).toEqual([1, 1]);

    device.setOnline(false);
    await pollNetwork();
    device.setOnline(true);
    await pollNetwork();
    expect(resumes()).toEqual([2, 2]);
  });

  it("resumes them again when the app returns to the foreground, and not while it is in the background", async () => {
    const device = await mount();
    device.setOnline(true);
    await pollNetwork();
    expect(resumes()).toEqual([1, 1]);

    await setVisibility("hidden");
    await pollNetwork();
    expect(resumes()).toEqual([1, 1]);
    await setVisibility("visible");
    await pollNetwork();
    expect(resumes()).toEqual([2, 2]);
  });

  it("keeps checking an interrupted melt while the app is ready", async () => {
    wallet.operations = [pendingMelt];
    const device = await mount();
    device.setOnline(true);
    await pollNetwork();
    const afterReady = commands.resumePendingCashuMelts.mock.calls.length;

    await act(async () => {
      await vi.advanceTimersByTimeAsync(9_000);
    });
    expect(commands.resumePendingCashuMelts.mock.calls.length).toBeGreaterThan(
      afterReady,
    );
  });

  it("retries a deferred receive after 30 seconds while the app stays ready", async () => {
    wallet.operations = [pendingDeferredReceive];
    const device = await mount();
    device.setOnline(true);
    await pollNetwork();
    const afterReady = commands.resumeDeferredCashuReceives.mock.calls.length;

    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(
      commands.resumeDeferredCashuReceives.mock.calls.length,
    ).toBeGreaterThan(afterReady);
  });
});
