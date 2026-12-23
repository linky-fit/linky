import { transactionIdForOperation } from "@linky-fit/linksync";
import { Result, Schema } from "effect";
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { makeWalletOps } from "@linky-fit/linky-core/state/wallet/opQueue";
import {
  MintUnreachable,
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
  it("resolves terminally when the mint reports the token already spent", async () => {
    const { save } = await setup(alreadySpent);
    const onResolved = vi.fn();

    await save("cashuBspenttoken", { onResolved });

    // Lets the message-driven auto-accept stop retrying the dead token; its
    // in-session dedup resets on reload.
    expect(onResolved).toHaveBeenCalledWith("terminal");
  });

  it.each([
    [{ automatic: true }, "alice", "Tickets"],
    [{ contactId: "bob", note: "Lunch" }, "bob", "Lunch"],
  ])(
    "records a token saved with %o as sent by %s",
    async (options, contactId, note) => {
      const transfer = receiveTransfer("pending");
      const { save, logPaymentEvent } = await setup(
        async () =>
          Result.succeed(
            new ReceiveReceipt({
              operationId: transfer.id,
              tokenText: transfer.tokenText,
              mint: transfer.mint,
              unit: transfer.unit,
              amount: transfer.amount,
            }),
          ),
        [],
        undefined,
        () => ({
          contactId: "alice",
          note: "Tickets",
          requestId: "request-1",
        }),
      );

      await save(transfer.tokenText, options);

      expect(logPaymentEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          contactId,
          note,
          details: {
            acceptedToken: transfer.tokenText,
            receivedProofIds: [],
            ...(contactId === "alice" ? { requestId: "request-1" } : {}),
          },
        }),
      );
    },
  );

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
    const statuses = (setStatus: ReturnType<typeof vi.fn>) =>
      setStatus.mock.calls.map(([status]) => status);

    it("shows the success check once another device's receive of the token syncs, without an error or a second history entry", async () => {
      const { awaitReceived, settle } = pendingConfirmation();
      const receive = vi.fn(alreadySpent);
      const {
        save,
        setStatus,
        showPaidOverlay,
        logPaymentEvent,
        runQueuedTask,
      } = await setup(receive, [], awaitReceived);

      const saving = save(testTokenText, { navigateToTokens: true });
      await vi.waitFor(() => expect(awaitReceived).toHaveBeenCalled());

      expect(awaitReceived).toHaveBeenCalledWith(
        testTokenText,
        SPENT_TOKEN_CONFIRMATION_MS,
      );
      expect(statuses(setStatus)).toEqual([
        "cashuAccepting",
        "cashuCheckingOtherDevices",
      ]);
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
      expect(statuses(setStatus)).toHaveLength(2);
      expect(receive).toHaveBeenCalledOnce();
      expect(logPaymentEvent).not.toHaveBeenCalled();
    });

    it("says the token was already redeemed when no receive of it syncs in time", async () => {
      const { save, setStatus, showPaidOverlay } = await setup(alreadySpent);

      await save(testTokenText);

      expect(statuses(setStatus)).toEqual([
        "cashuAccepting",
        "cashuCheckingOtherDevices",
        "cashuAlreadySpent",
      ]);
      expect(showPaidOverlay).not.toHaveBeenCalled();
    });

    it("stays silent about a token once the user receives another one", async () => {
      const { awaitReceived, settle } = pendingConfirmation();
      const transfer = receiveTransfer("pending");
      const receive = vi.fn<ReceiveCashuToken>(async (text) =>
        text === testTokenText
          ? Result.fail(new TokenAlreadySpent({ mint }))
          : Result.fail(new TokenAlreadyKnown({ operationId: transfer.id })),
      );
      const { save, setStatus, showPaidOverlay } = await setup(
        receive,
        [],
        awaitReceived,
      );

      const first = save(testTokenText);
      await vi.waitFor(() => expect(awaitReceived).toHaveBeenCalled());
      await save("cashuBother");
      setStatus.mockClear();
      settle(true);
      await first;

      expect(showPaidOverlay).not.toHaveBeenCalled();
      expect(setStatus).not.toHaveBeenCalled();
    });

    it("does not wait for an automatic receive", async () => {
      const awaitReceived = vi.fn<AwaitReceived>(async () => true);
      const { save, setStatus, showPaidOverlay } = await setup(
        alreadySpent,
        [],
        awaitReceived,
      );

      await save(testTokenText, { automatic: true });

      expect(awaitReceived).not.toHaveBeenCalled();
      expect(setStatus).not.toHaveBeenCalled();
      expect(showPaidOverlay).not.toHaveBeenCalled();
    });

    it("does not wait after any other failure", async () => {
      const awaitReceived = vi.fn<AwaitReceived>(async () => true);
      const { save, setStatus } = await setup(
        async () => Result.fail(new MintUnreachable({ mint, detail: null })),
        [],
        awaitReceived,
      );

      await save(testTokenText);

      expect(awaitReceived).not.toHaveBeenCalled();
      expect(statuses(setStatus).at(-1)).toMatch(/^cashuAcceptFailed: /);
    });
  });
});
