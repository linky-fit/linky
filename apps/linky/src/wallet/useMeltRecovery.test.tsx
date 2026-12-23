import {
  Amount,
  MeltReceipt,
  MeltResumeResult,
  MintUrl,
  NonNegativeAmount,
  OperationId,
  PaymentPreimage,
  QuoteId,
  StoredOperation,
} from "@linky-fit/linkshu";
import {
  OwnerId,
  TransactionId,
  transactionIdForOperation,
  type TransactionRecord,
} from "@linky-fit/linksync";
import { Effect, Schema } from "effect";
import { RegistryContext } from "@linky-fit/linkstr-react";
import { act } from "react";
import {
  afterEach,
  assert,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { renderIntoDocument } from "../../test/renderIntoDocument";
import {
  useMeltRecovery as useCoreMeltRecovery,
  type UseMeltRecoveryParams,
} from "@linky-fit/linky-core/react/wallet/useMeltRecovery";
import { makeOnlineRegistry, NO_RECONNECT } from "../../test/networkReady";
import { useNetworkReady } from "../shell/useNetworkReady";

/** The recovery as WalletSync runs it through useWalletResumes: online and visible while the network is ready. */
const useMeltRecovery = (
  params: Omit<
    UseMeltRecoveryParams,
    "online" | "subscribeReconnect" | "visible"
  >,
): void => {
  const { ready } = useNetworkReady();
  useCoreMeltRecovery({
    ...params,
    online: ready,
    subscribeReconnect: NO_RECONNECT,
    visible: ready,
  });
};

type Params = Parameters<typeof useMeltRecovery>[0];

const updateMock = vi.fn<Params["transactions"]["update"]>(() => Effect.void);

const result = (
  status: MeltResumeResult["status"],
  quoteId = "quote-1",
): MeltResumeResult =>
  new MeltResumeResult({
    quoteId: QuoteId.make(quoteId),
    mint: MintUrl.make("https://mint.example"),
    operationId: OperationId.make("op-1"),
    amount: Amount.make(40),
    status,
    receipt:
      status === "paid"
        ? new MeltReceipt({
            mint: MintUrl.make("https://mint.example"),
            quoteId: QuoteId.make(quoteId),
            paidAmount: Amount.make(40),
            feeReserve: NonNegativeAmount.make(2),
            feePaid: NonNegativeAmount.make(1),
            changeAmount: NonNegativeAmount.make(1),
          })
        : null,
  });

const meltOperation = (
  id: string,
  status: StoredOperation["status"] = "pending",
): StoredOperation =>
  Schema.decodeUnknownSync(StoredOperation)({
    id,
    kind: "melt",
    status,
    mint: "https://mint.example",
    unit: "sat",
    keysetId: null,
    amount: 40,
    feeReserve: 2,
    inputsTotal: 43,
    quoteId: `quote-${id}`,
    invoice: null,
    sourceMint: null,
    counter: null,
    locked: null,
    expiresAt: null,
    createdAt: 1_700_000_000,
    tokenText: null,
    error: null,
  });

/** Evolu ids are 22 base64url characters; the test names are padded into that shape. */
const transactionId = (name: string) =>
  TransactionId.orThrow(name.padEnd(22, "A"));

const pendingRow = (
  id: string,
  quoteId: string | null,
  status: TransactionRecord["status"] = "pending",
): TransactionRecord => ({
  id: transactionId(id),
  ownerId: OwnerId.orThrow("AAAAAAAAAAAAAAAAAAAAAA"),
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  createdAtSec: 1,
  direction: "out",
  status,
  category: "lightning",
  amount: null,
  fee: null,
  method: "lightning_invoice",
  note: null,
  detailsJson:
    quoteId === null ? null : JSON.stringify({ meltQuoteId: quoteId }),
  iconKind: null,
  contactId: null,
  mint: "https://mint.example",
  unit: null,
  error: null,
  pendingLabel: null,
  label: null,
});

let visibility: DocumentVisibilityState = "visible";

const setVisibility = async (next: DocumentVisibilityState) => {
  visibility = next;
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
};

let device = makeOnlineRegistry();

/** Takes the device off or back online; `useNetworkReady` notices on its next 3 s poll. */
const setOnline = async (online: boolean) => {
  device.setOnline(online);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3_000);
  });
};

const advance = async (ms: number) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

const mount = async (
  initial: {
    results?: ReadonlyArray<MeltResumeResult>;
    operations?: ReadonlyArray<StoredOperation>;
    records?: ReadonlyArray<TransactionRecord>;
  } = {},
) => {
  const resumePendingCashuMelts = vi.fn<
    NonNullable<Params["resumePendingCashuMelts"]>
  >(async () => initial.results ?? []);
  const pushToast = vi.fn();
  const paramsWith = (
    operations: ReadonlyArray<StoredOperation>,
    records: ReadonlyArray<TransactionRecord>,
  ): Params => ({
    operations,
    pushToast,
    records,
    resumePendingCashuMelts,
    t: (key) => key,
    transactions: { update: updateMock },
  });
  const Probe = (props: { params: Params }) => {
    useMeltRecovery(props.params);
    return null;
  };
  device = makeOnlineRegistry();
  const view = await renderIntoDocument(
    <RegistryContext.Provider value={device.registry}>
      <Probe
        params={paramsWith(initial.operations ?? [], initial.records ?? [])}
      />
    </RegistryContext.Provider>,
  );
  // The launch pass runs on mount; let its promise chain settle.
  await act(async () => {
    await Promise.resolve();
  });
  return {
    ...view,
    pushToast,
    resumePendingCashuMelts,
    rerenderWith: (
      operations: ReadonlyArray<StoredOperation>,
      records: ReadonlyArray<TransactionRecord> = [],
    ) =>
      view.rerender(
        <RegistryContext.Provider value={device.registry}>
          <Probe params={paramsWith(operations, records)} />
        </RegistryContext.Provider>,
      ),
  };
};

beforeEach(() => {
  visibility = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(
    () => visibility,
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("useMeltRecovery history", () => {
  it("marks the matching pending transaction paid with amount and fee", async () => {
    const view = await mount({
      results: [result("paid")],
      records: [
        pendingRow("tx-other", "quote-9"),
        pendingRow("tx-settled", "quote-1", "ok"),
        pendingRow("tx-1", "quote-1"),
        pendingRow("tx-chat", null),
      ],
    });

    expect(updateMock).toHaveBeenCalledTimes(1);
    expect(updateMock).toHaveBeenCalledWith(transactionId("tx-1"), {
      status: "ok",
      amount: 40,
      fee: 1,
    });
    expect(view.pushToast).toHaveBeenCalledWith("payPendingPaid");
    await view.unmount();
  });

  it("keeps updating rows and toasting when one row's update fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    updateMock.mockImplementationOnce(() => Effect.die(new Error("quota")));
    const view = await mount({
      results: [result("paid"), result("unpaid", "quote-2")],
      records: [pendingRow("tx-1", "quote-1"), pendingRow("tx-2", "quote-2")],
    });

    expect(updateMock).toHaveBeenCalledTimes(2);
    expect(updateMock).toHaveBeenLastCalledWith(transactionId("tx-2"), {
      status: "error",
      error: "Lightning payment failed",
    });
    expect(view.pushToast).toHaveBeenCalledWith("payPendingPaid");
    expect(view.pushToast).toHaveBeenCalledWith("payPendingFailed");
    await view.unmount();
  });

  it("leaves a pending row of the same quote at another mint alone", async () => {
    const view = await mount({
      results: [result("paid")],
      records: [
        { ...pendingRow("tx-1", "quote-1"), mint: "https://other.example" },
      ],
    });

    expect(updateMock).not.toHaveBeenCalled();
    await view.unmount();
  });

  it("marks an unpaid melt failed", async () => {
    const view = await mount({
      results: [result("unpaid")],
      records: [pendingRow("tx-1", "quote-1")],
    });

    expect(updateMock).toHaveBeenCalledWith(transactionId("tx-1"), {
      status: "error",
      error: "Lightning payment failed",
    });
    expect(view.pushToast).toHaveBeenCalledWith("payPendingFailed");
    await view.unmount();
  });

  it("touches nothing while the mint has not settled the payment", async () => {
    const view = await mount({
      results: [result("pending"), result("unresolved")],
      records: [pendingRow("tx-1", "quote-1")],
    });

    expect(updateMock).not.toHaveBeenCalled();
    expect(view.pushToast).not.toHaveBeenCalled();
    await view.unmount();
  });

  it("settles a pending row whose melt closed before the row was written, without a second toast", async () => {
    const paid = meltOperation("op-paid", "paid");
    const unpaid = meltOperation("op-unpaid", "unpaid");
    const view = await mount({ operations: [paid, unpaid] });
    expect(view.resumePendingCashuMelts).toHaveBeenCalledTimes(1);

    // The payer's pending rows land after a pass already closed both melts.
    await view.rerenderWith(
      [paid, unpaid],
      [
        {
          ...pendingRow("ignored", null),
          id: transactionIdForOperation(paid.id),
        },
        pendingRow("tx-unpaid", "quote-op-unpaid"),
      ],
    );
    await act(async () => {
      await Promise.resolve();
    });

    expect(view.resumePendingCashuMelts).toHaveBeenCalledTimes(2);
    expect(updateMock).toHaveBeenCalledWith(
      transactionIdForOperation(paid.id),
      { status: "ok", amount: 40 },
    );
    expect(updateMock).toHaveBeenCalledWith(transactionId("tx-unpaid"), {
      status: "error",
      error: "Lightning payment failed",
    });
    expect(view.pushToast).not.toHaveBeenCalled();
    await view.unmount();
  });
});

describe("useMeltRecovery of a row that syncs late", () => {
  it("still adds the preimage of the pass that settled its melt", async () => {
    const preimage = PaymentPreimage.make("5e".repeat(32));
    const paid = result("paid");
    assert(paid.receipt !== null);
    const view = await mount({
      results: [
        new MeltResumeResult({
          ...paid,
          receipt: new MeltReceipt({ ...paid.receipt, preimage }),
        }),
      ],
    });
    view.resumePendingCashuMelts.mockResolvedValue([]);

    const paidOperation = meltOperation("op-1", "paid");
    const id = transactionIdForOperation(paidOperation.id);
    await view.rerenderWith(
      [paidOperation],
      [{ ...pendingRow("tx-1", "quote-1"), id }],
    );
    await act(async () => {
      await Promise.resolve();
    });

    expect(updateMock).toHaveBeenCalledExactlyOnceWith(id, {
      status: "ok",
      amount: 40,
      fee: 1,
      detailsJson: JSON.stringify({
        meltQuoteId: "quote-1",
        lightningPreimage: preimage,
      }),
    });
    expect(view.pushToast).toHaveBeenCalledOnce();
    await view.unmount();
  });
});

describe("useMeltRecovery checks", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it("never runs two passes at once", async () => {
    const view = await mount({ operations: [meltOperation("op-1")] });
    view.resumePendingCashuMelts.mockImplementation(
      () => new Promise(() => {}),
    );
    await advance(3_000);
    const stuckAt = view.resumePendingCashuMelts.mock.calls.length;

    await advance(120_000);
    await setVisibility("hidden");
    await setVisibility("visible");
    await setOnline(true);
    expect(view.resumePendingCashuMelts).toHaveBeenCalledTimes(stuckAt);
    await view.unmount();
  });
});
