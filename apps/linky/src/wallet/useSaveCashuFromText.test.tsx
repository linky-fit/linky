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
  KeysetId,
  MintRejected,
  MintUrl,
  OperationId,
  ReceiveDeferred,
  ReceiveReceipt,
  TokenAlreadyKnown,
  TokenAlreadySpent,
  TokenParseFailed,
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

  it("classifies a token from a contact's chat as received from that contact", async () => {
    const transfer = receiveTransfer("pending");
    const { save, logPaymentEvent } = await setup(async () =>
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

    await save(transfer.tokenText, { automatic: true, contactId: "contact-1" });

    expect(logPaymentEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        contactId: "contact-1",
        direction: "in",
        paymentType: "received_contact",
        status: "ok",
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

  it("reports a spent token the user pasted", async () => {
    const { save, setStatus, logPaymentEvent } = await setup(alreadySpent);

    await save("cashuBspenttoken");

    expect(setStatus).toHaveBeenCalledWith("cashuAccepting");
    expect(setStatus).toHaveBeenLastCalledWith(
      expect.stringContaining("cashuAcceptFailed"),
    );
    expect(logPaymentEvent).toHaveBeenCalledOnce();
  });

  it("stays silent on a spent token an automatic receive found in history", async () => {
    const { save, setStatus, logPaymentEvent } = await setup(alreadySpent);
    const onResolved = vi.fn();

    await save("cashuBspenttoken", { automatic: true, onResolved });

    expect(onResolved).toHaveBeenCalledWith("terminal");
    expect(setStatus).not.toHaveBeenCalled();
    expect(logPaymentEvent).not.toHaveBeenCalled();
  });

  it("puts a pasted token back into the draft when its mint was busy", async () => {
    const { save, setCashuDraft } = await setup(mintBusy);

    await save("cashuBbusymint");

    expect(draftAfterUpdates(setCashuDraft, "cashuBbusymint")).toBe(
      "cashuBbusymint",
    );
  });

  it("clears the draft after a receive that can never succeed", async () => {
    const { save, setCashuDraft } = await setup(alreadySpent);

    await save("cashuBspenttoken");

    expect(draftAfterUpdates(setCashuDraft, "cashuBspenttoken")).toBe("");
  });

  it("clears the draft and resolves terminally after the mint rejected the token", async () => {
    const { save, setCashuDraft } = await setup(async () =>
      Result.fail(
        new MintRejected({ mint, code: 11001, detail: "invalid proofs" }),
      ),
    );
    const onResolved = vi.fn();

    await save("cashuBrejected", { onResolved });

    expect(draftAfterUpdates(setCashuDraft, "cashuBrejected")).toBe("");
    expect(onResolved).toHaveBeenCalledWith("terminal");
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

  it("keeps the paste draft for an automatic receive", async () => {
    const { save, setCashuDraft } = await setup(alreadySpent);

    await save("cashuBspenttoken", { automatic: true });

    expect(setCashuDraft).not.toHaveBeenCalled();
  });

  it("stays silent on an automatic receive that throws", async () => {
    const { save, setStatus, logPaymentEvent } = await setup(async () => {
      throw new Error("mint unreachable");
    });
    const onResolved = vi.fn();

    await save("cashuBtransient", { automatic: true, onResolved });

    expect(onResolved).toHaveBeenCalledWith("transient");
    expect(setStatus).not.toHaveBeenCalled();
    expect(logPaymentEvent).not.toHaveBeenCalled();
  });

  it("logs no history failure for an automatic receive that will be retried", async () => {
    const { save, logPaymentEvent } = await setup(async () =>
      Result.fail(
        new CounterLockTimeout({
          mint,
          unit: CurrencyUnit.make("sat"),
          keysetId: KeysetId.make("009a1f293253e41e"),
        }),
      ),
    );
    const onResolved = vi.fn();

    await save("cashuBlocked", { automatic: true, onResolved });

    expect(onResolved).toHaveBeenCalledWith("transient");
    expect(logPaymentEvent).not.toHaveBeenCalled();
  });

  it("logs a terminal failure of an automatic receive", async () => {
    const { save, setStatus, logPaymentEvent } = await setup(async () =>
      Result.fail(
        new TokenParseFailed({ reason: "undecodable", detail: null }),
      ),
    );

    await save("cashuBbroken", { automatic: true });

    expect(setStatus).not.toHaveBeenCalled();
    expect(logPaymentEvent).toHaveBeenCalledOnce();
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
