import {
  Amount,
  CurrencyUnit,
  DeferredReceiveResult,
  MintUrl,
  OperationId,
  ReceiveReceipt,
  TokenText,
} from "@linky-fit/linkshu";
import { RegistryContext } from "@linky-fit/linkstr-react";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeWalletOps } from "@linky-fit/linky-core/state/wallet/opQueue";
import { renderIntoDocument } from "../../test/renderIntoDocument";
import {
  useDeferredReceiveRetry as useCoreDeferredReceiveRetry,
  type UseDeferredReceiveRetryParams,
} from "@linky-fit/linky-core/react/wallet/useDeferredReceiveRetry";
import { makeOnlineRegistry, NO_RECONNECT } from "../../test/networkReady";
import { useNetworkReady } from "../shell/useNetworkReady";

/** The retry as WalletSync runs it: ready while the device is online and the app in the foreground. */
const useDeferredReceiveRetry = (
  params: Omit<
    UseDeferredReceiveRetryParams,
    "onlineReady" | "subscribeReconnect"
  >,
): void =>
  useCoreDeferredReceiveRetry({
    ...params,
    onlineReady: useNetworkReady().ready,
    subscribeReconnect: NO_RECONNECT,
  });

type Params = Parameters<typeof useDeferredReceiveRetry>[0];

const mint = MintUrl.make("https://mint.example");
const sat = CurrencyUnit.make("sat");
const receiveId = OperationId.make("AQEBAQEBAQEBAQEBAQEBAQ");

const result = (
  status: DeferredReceiveResult["status"],
): DeferredReceiveResult =>
  new DeferredReceiveResult({
    operationId: OperationId.make("AgICAgICAgICAgICAgICAg"),
    mint,
    unit: sat,
    amount: Amount.make(21),
    status,
    receipt:
      status === "received"
        ? new ReceiveReceipt({
            operationId: receiveId,
            tokenText: TokenText.make("cashuBresigned"),
            mint,
            unit: sat,
            amount: Amount.make(20),
          })
        : null,
  });

const settle = () =>
  act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });

let visibility: DocumentVisibilityState = "visible";

/** Moves the app to the background or back, which the page's visibility tells React Native's AppState. */
const setVisibility = async (next: DocumentVisibilityState) => {
  visibility = next;
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
};

const mount = async (
  results: ReadonlyArray<DeferredReceiveResult>,
  deferredCount: number,
  resume: Params["resumeDeferredCashuReceives"] = vi.fn(async () => results),
  runQueued: Params["runQueued"] = makeWalletOps(() => {}).runQueuedTask,
) => {
  const device = makeOnlineRegistry();
  const params: Params = {
    deferredCount,
    runQueued,
    formatDisplayedAmountParts: (amount) => ({
      amountText: String(amount),
      approxPrefix: "",
      unitLabel: "sat",
    }),
    isMintDeleted: () => false,
    logPaymentEvent: vi.fn(),
    mintInfoByUrl: new Map(),
    refreshMintInfo: vi.fn(async () => undefined),
    rememberCashuTokenKnown: vi.fn(),
    resumeDeferredCashuReceives: resume,
    showPaidOverlay: vi.fn(),
    t: (key) => (key === "paidReceived" ? "Received {amount} {unit}" : key),
    touchMintInfo: vi.fn(),
  };
  const Probe = () => {
    useDeferredReceiveRetry(params);
    return null;
  };
  const view = await renderIntoDocument(
    <RegistryContext.Provider value={device.registry}>
      <Probe />
    </RegistryContext.Provider>,
  );
  await settle();
  return { ...view, params };
};

beforeEach(() => {
  vi.useFakeTimers();
  visibility = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(
    () => visibility,
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("useDeferredReceiveRetry", () => {
  it("never runs a second pass while one is still running", async () => {
    let finishPass = (): void => undefined;
    const resume = vi.fn(
      () =>
        new Promise<ReadonlyArray<DeferredReceiveResult>>((resolve) => {
          finishPass = () => resolve([result("pending")]);
        }),
    );
    const view = await mount([], 1, resume);

    // Back from the background starts a pass while the launch pass still runs.
    await setVisibility("hidden");
    await setVisibility("visible");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(resume).toHaveBeenCalledOnce();
    await act(async () => {
      finishPass();
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(resume).toHaveBeenCalledTimes(2);
    await view.unmount();
  });

  it("runs a pass in the wallet queue, after the receive ahead of it", async () => {
    let freeQueue = (): void => undefined;
    const queueFree = new Promise<void>((resolve) => {
      freeQueue = resolve;
    });
    const resume = vi.fn(async () => [result("pending")]);
    const view = await mount([], 1, resume, async (task) => {
      await queueFree;
      return task();
    });

    expect(resume).not.toHaveBeenCalled();
    await act(async () => {
      freeQueue();
      await Promise.resolve();
    });
    expect(resume).toHaveBeenCalledOnce();
    await view.unmount();
  });
});
