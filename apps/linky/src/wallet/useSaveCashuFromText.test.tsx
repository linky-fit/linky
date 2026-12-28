import { transactionIdForOperation } from "@linky-fit/linksync";
import { Result, Schema } from "effect";
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { makeWalletOps } from "@linky-fit/linky-core/state/wallet/opQueue";
import {
  MintRejected,
  MintUrl,
  OperationId,
  ReceiveReceipt,
  TokenAlreadyKnown,
  TokenAlreadySpent,
  TokenTransfer,
} from "@linky-fit/linkshu";
import { createTransferFixture } from "@linky-fit/linky-core/testing/cashuInventory";
import { testTokenText } from "../../test/cashuToken";
import { renderIntoDocument } from "../../test/renderIntoDocument";
import type { Translate } from "@linky-fit/linky-core/i18n/index";
import type { ReceiveCashuToken } from "@linky-fit/linky-core/state/linkshu/commands";
import { useCashuDomain } from "@linky-fit/linky-core/react/wallet/useCashuDomain";
import {
  SPENT_TOKEN_CONFIRMATION_MS,
  useSaveCashuFromText as useCoreSaveCashuFromText,
  type UseSaveCashuFromTextParams,
} from "@linky-fit/linky-core/react/wallet/useSaveCashuFromText";

/** The save opening nothing afterwards. */
const useSaveCashuFromText = (
  params: Omit<UseSaveCashuFromTextParams, "navigate">,
) => useCoreSaveCashuFromText({ ...params, navigate: () => {} });

type SaveCashuFromText = ReturnType<typeof useSaveCashuFromText>;
type SetDraft = React.Dispatch<React.SetStateAction<string>>;
type AwaitReceived = UseSaveCashuFromTextParams["awaitCashuTokenReceived"];

const translateToKey: Translate = (key) => key;

const setup = async (
  receiveCashuToken: ReceiveCashuToken,
  cashuTransfers: readonly TokenTransfer[] = [],
  awaitCashuTokenReceived: AwaitReceived = async () => false,
  findTokenSource: UseSaveCashuFromTextParams["findTokenSource"] = () => null,
) => {
  const ref: { current: SaveCashuFromText | null } = { current: null };
  const setStatus = vi.fn();
  const setCashuDraft = vi.fn<SetDraft>();
  const logPaymentEvent = vi.fn();
  const showPaidOverlay = vi.fn();
  const { runQueuedTask } = makeWalletOps(() => {});

  const Probe = (): null => {
    const cashu = useCashuDomain({ cashuTransfers, walletLoaded: true });
    const save = useSaveCashuFromText({
      allowTestMints: true,
      reviewToken: vi.fn(),
      awaitCashuTokenReceived,
      findTokenSource,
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
      runQueued: runQueuedTask,
      setStatus,
      showPaidOverlay,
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
  return {
    save: ref.current,
    setStatus,
    setCashuDraft,
    logPaymentEvent,
    showPaidOverlay,
    runQueuedTask,
  };
};

const receiveTransfer = (status: "pending" | "done") =>
  Schema.decodeUnknownSync(TokenTransfer)(
    createTransferFixture({ kind: "receive", status }),
  );

const mint = MintUrl.make("https://x.cz");

const alreadySpent: ReceiveCashuToken = async (_, options) => {
  options?.onStart?.();
  return Result.fail(new TokenAlreadySpent({ mint }));
};

describe("useSaveCashuFromText", () => {
  it("keeps the existing draft while the receive is queued and after a refusal", async () => {
    const { save, setCashuDraft } = await setup(async () =>
      Result.fail(new MintRejected({ mint, code: 10003, detail: "refused" })),
    );
    let draft: string = testTokenText;
    setCashuDraft.mockImplementation((next) => {
      draft = typeof next === "function" ? next(draft) : next;
    });

    const saving = save(testTokenText);
    expect(draft).toBe(testTokenText);
    await saving;
    expect(draft).toBe(testTokenText);
  });

  it("reports a rejected wallet task as retryable and leaves the draft alone", async () => {
    const { save, setCashuDraft, setStatus } = await setup(async () => {
      throw new Error("wallet unavailable");
    });
    const onResolved = vi.fn();

    await save(testTokenText, { onResolved });

    expect(onResolved).toHaveBeenCalledWith("transient");
    expect(setStatus).toHaveBeenCalledWith("cashuAcceptFailed");
    expect(setCashuDraft).not.toHaveBeenCalled();
  });

  it("resolves terminally when the mint reports the token already spent", async () => {
    const { save } = await setup(alreadySpent);
    const onResolved = vi.fn();

    await save("cashuBspenttoken", { onResolved });

    // Lets the message-driven auto-accept stop retrying the dead token; its
    // in-session dedup resets on reload.
    expect(onResolved).toHaveBeenCalledWith("terminal");
  });

  it("records a token under its message, even one that loads during the receive", async () => {
    const transfer = receiveTransfer("pending");
    let source: ReturnType<UseSaveCashuFromTextParams["findTokenSource"]> =
      null;
    const { save, logPaymentEvent } = await setup(
      async () => {
        source = {
          contactId: "alice",
          note: "Tickets",
          requestId: "request-1",
        };
        return Result.succeed(
          new ReceiveReceipt({
            operationId: transfer.id,
            tokenText: transfer.tokenText,
            mint: transfer.mint,
            unit: transfer.unit,
            amount: transfer.amount,
          }),
        );
      },
      [],
      undefined,
      () => source,
    );

    await save(transfer.tokenText, { automatic: true });

    expect(logPaymentEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        contactId: "alice",
        note: "Tickets",
        details: {
          acceptedToken: transfer.tokenText,
          receivedProofIds: [],
          requestId: "request-1",
        },
      }),
    );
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
      onStart: expect.any(Function),
    });
    expect(logPaymentEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "ok",
        transactionId: transactionIdForOperation(transfer.id),
      }),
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
      onStart: expect.any(Function),
    });
    expect(onResolved).toHaveBeenCalledWith("terminal");
    expect(setStatus).not.toHaveBeenCalled();
  });

  describe("a token the mint reports spent", () => {
    /** A confirmation the test settles, as the other device's receive syncing in or the wait running out. */
    const pendingConfirmation = () => {
      let settle: (received: boolean) => void = () => {};
      const awaitReceived = vi.fn<AwaitReceived>(
        () =>
          new Promise<boolean>((resolve) => {
            settle = resolve;
          }),
      );
      return { awaitReceived, settle: (received: boolean) => settle(received) };
    };
    it("shows the success check once another device's receive of the token syncs, without an error or a second history entry", async () => {
      const { awaitReceived, settle } = pendingConfirmation();
      const receive = vi.fn(alreadySpent);
      const { save, showPaidOverlay, logPaymentEvent, runQueuedTask } =
        await setup(receive, [], awaitReceived);

      const saving = save(testTokenText, { navigateToTokens: true });
      await vi.waitFor(() => expect(awaitReceived).toHaveBeenCalled());

      expect(awaitReceived).toHaveBeenCalledWith(
        testTokenText,
        SPENT_TOKEN_CONFIRMATION_MS,
      );
      expect(showPaidOverlay).not.toHaveBeenCalled();
      // The wait holds no turn in the wallet queue.
      await expect(runQueuedTask(async () => "free")).resolves.toBe("free");

      settle(true);
      await saving;

      expect(showPaidOverlay).toHaveBeenCalledExactlyOnceWith("cashuAccepted", {
        direction: "in",
        amountSat: null,
        contact: null,
      });
      expect(receive).toHaveBeenCalledOnce();
      expect(logPaymentEvent).not.toHaveBeenCalled();
    });
  });
});
