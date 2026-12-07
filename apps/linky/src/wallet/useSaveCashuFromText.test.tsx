import { transactionIdForOperation } from "@linky-fit/linksync";
import { Result, Schema } from "effect";
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { makeWalletOps } from "@linky-fit/linky-core/state/wallet/opQueue";
import type { Mock } from "vitest";
import {
  Amount,
  CounterLockTimeout,
  CurrencyUnit,
  MintUrl,
  OperationId,
  ReceiveDeferred,
  ReceiveReceipt,
  TokenAlreadyKnown,
  TokenAlreadySpent,
  TokenTransfer,
} from "@linky-fit/linkshu";
import { createTransferFixture } from "@linky-fit/linky-core/testing/cashuInventory";
import { renderIntoDocument } from "../../test/renderIntoDocument";
import type { Translate } from "@linky-fit/linky-core/i18n/index";
import type { ReceiveCashuToken } from "@linky-fit/linky-core/state/linkshu/commands";
import { useCashuDomain } from "@linky-fit/linky-core/react/wallet/useCashuDomain";
import {
  useSaveCashuFromText as useCoreSaveCashuFromText,
  type UseSaveCashuFromTextParams,
} from "@linky-fit/linky-core/react/wallet/useSaveCashuFromText";

/** The save opening nothing afterwards. */
const useSaveCashuFromText = (
  params: Omit<UseSaveCashuFromTextParams, "navigate">,
) => useCoreSaveCashuFromText({ ...params, navigate: () => {} });

type SaveCashuFromText = ReturnType<typeof useSaveCashuFromText>;
type SetDraft = React.Dispatch<React.SetStateAction<string>>;

const translateToKey: Translate = (key) => key;

const setup = async (
  receiveCashuToken: ReceiveCashuToken,
  cashuTransfers: readonly TokenTransfer[] = [],
) => {
  const ref: { current: SaveCashuFromText | null } = { current: null };
  const setStatus = vi.fn();
  const setCashuDraft = vi.fn<SetDraft>();
  const logPaymentEvent = vi.fn();

  const Probe = (): null => {
    const cashu = useCashuDomain({ cashuTransfers, walletLoaded: true });
    const save = useSaveCashuFromText({
      allowTestMints: true,
      formatDisplayedAmountParts: () => ({
        amountText: "0",
        approxPrefix: "",
        unitLabel: "sat",
      }),
      isCashuTokenStored: cashu.isCashuTokenStored,
      isMintDeleted: () => false,
      logPaymentEvent,
      mintInfoByUrl: new Map(),
      receiveCashuToken,
      refreshMintInfo: async () => undefined,
      rememberCashuTokenKnown: cashu.rememberCashuTokenKnown,
      setCashuDraft,
      runQueued: makeWalletOps(() => {}).runQueuedTask,
      setStatus,
      showPaidOverlay: () => undefined,
      t: translateToKey,
      touchMintInfo: () => undefined,
    });
    React.useEffect(() => {
      ref.current = save;
    }, [save]);
    return null;
  };

  await renderIntoDocument(<Probe />);
  if (!ref.current) throw new Error("hook did not render");
  return { save: ref.current, setStatus, setCashuDraft, logPaymentEvent };
};

const receiveTransfer = (status: "pending" | "done") =>
  Schema.decodeUnknownSync(TokenTransfer)(
    createTransferFixture({ kind: "receive", status }),
  );

const mint = MintUrl.make("https://x.cz");

const alreadySpent: ReceiveCashuToken = async () =>
  Result.fail(new TokenAlreadySpent({ mint }));

const mintBusy: ReceiveCashuToken = async () =>
  Result.fail(
    new CounterLockTimeout({
      mint,
      unit: CurrencyUnit.make("sat"),
      keysetId: null,
    }),
  );

/** The draft as React state would hold it after the hook's updates. */
const draftAfterUpdates = (
  setCashuDraft: Mock<SetDraft>,
  typed: string,
): string =>
  setCashuDraft.mock.calls.reduce(
    (draft, [next]) => (typeof next === "function" ? next(draft) : next),
    typed,
  );

const deferred: ReceiveCashuToken = async () =>
  Result.fail(
    new ReceiveDeferred({
      mint,
      operationId: OperationId.make("AQEBAQEBAQEBAQEBAQEBAQ"),
      amount: Amount.make(21),
    }),
  );

describe("useSaveCashuFromText", () => {
  it("resolves terminally when the mint reports the token already spent", async () => {
    const { save } = await setup(alreadySpent);
    const onResolved = vi.fn();

    await save("cashuBspenttoken", { onResolved });

    // Lets the message-driven auto-accept stop retrying the dead token; its
    // in-session dedup resets on reload.
    expect(onResolved).toHaveBeenCalledWith("terminal");
  });

  it("resolves transiently on an unexpected receive failure", async () => {
    const { save } = await setup(async () => {
      throw new Error("mint unreachable");
    });
    const onResolved = vi.fn();

    await save("cashuBtransient", { onResolved });

    expect(onResolved).toHaveBeenCalledWith("transient");
  });

  it("resumes a receive a reload left pending and records it in history", async () => {
    const transfer = receiveTransfer("pending");
    const receive = vi.fn<ReceiveCashuToken>(async () =>
      Result.succeed(
        new ReceiveReceipt({
          operationId: transfer.id,
          tokenText: transfer.tokenText,
          mint: transfer.mint,
          unit: transfer.unit,
          amount: transfer.amount,
        }),
      ),
    );
    const { save, logPaymentEvent } = await setup(receive, [transfer]);

    await save(transfer.tokenText);

    expect(receive).toHaveBeenCalledWith(transfer.tokenText, {
      automatic: false,
    });
    expect(logPaymentEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        paymentType: "received_token",
        status: "ok",
        transactionId: transactionIdForOperation(transfer.id),
      }),
    );
  });

  it("records the request id a payload named with the amount that reached the wallet", async () => {
    const transfer = receiveTransfer("pending");
    const { save, logPaymentEvent } = await setup(async () =>
      Result.succeed(
        new ReceiveReceipt({
          operationId: transfer.id,
          tokenText: transfer.tokenText,
          mint: transfer.mint,
          unit: transfer.unit,
          amount: Amount.make(20),
        }),
      ),
    );

    await save(transfer.tokenText, { requestId: "request-1" });

    expect(logPaymentEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 20,
        details: expect.objectContaining({ requestId: "request-1" }),
        direction: "in",
        paymentType: "received_request",
        method: "cashu_receive",
        status: "ok",
        unit: transfer.unit,
      }),
    );
  });

  it("reports a finished receive as already saved without receiving again", async () => {
    const transfer = receiveTransfer("done");
    const receive = vi.fn<ReceiveCashuToken>();
    const { save, setStatus } = await setup(receive, [transfer]);
    const onResolved = vi.fn();

    await save(transfer.tokenText, { onResolved });

    expect(setStatus).toHaveBeenCalledWith("cashuExists");
    expect(receive).not.toHaveBeenCalled();
    expect(onResolved).toHaveBeenCalledWith("terminal");
  });

  it("puts a pasted token back into the draft when its mint was busy", async () => {
    const { save, setCashuDraft } = await setup(mintBusy);

    await save("cashuBbusymint");

    expect(draftAfterUpdates(setCashuDraft, "cashuBbusymint")).toBe(
      "cashuBbusymint",
    );
  });

  it("asks linkshu for an automatic receive, so a discarded token stays discarded", async () => {
    const receive = vi.fn<ReceiveCashuToken>(async () =>
      Result.fail(
        new TokenAlreadyKnown({
          operationId: OperationId.make("AQEBAQEBAQEBAQEBAQEBAQ"),
        }),
      ),
    );
    const { save, setStatus } = await setup(receive);
    const onResolved = vi.fn();

    await save("cashuBdiscarded", { automatic: true, onResolved });

    expect(receive).toHaveBeenCalledWith("cashuBdiscarded", {
      automatic: true,
    });
    expect(onResolved).toHaveBeenCalledWith("terminal");
    expect(setStatus).not.toHaveBeenCalled();
  });

  it("tells the user a pasted token is kept while its mint is unreachable", async () => {
    const { save, setStatus, setCashuDraft, logPaymentEvent } =
      await setup(deferred);
    const onResolved = vi.fn();

    await save("cashuBdeferred", { onResolved });

    // Left open: if linkshu's retry fails at the swap, the message's next
    // auto-accept resumes the failed receive.
    expect(onResolved).toHaveBeenCalledWith("transient");
    expect(setStatus).toHaveBeenLastCalledWith("cashuReceiveDeferred");
    expect(logPaymentEvent).not.toHaveBeenCalled();
    expect(draftAfterUpdates(setCashuDraft, "cashuBdeferred")).toBe("");
  });
});
