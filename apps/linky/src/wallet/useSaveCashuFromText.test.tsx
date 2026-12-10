import { transactionIdForOperation } from "@linky-fit/linksync";
import { Result, Schema } from "effect";
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { makeWalletOps } from "@linky-fit/linky-core/state/wallet/opQueue";
import {
  MintUrl,
  OperationId,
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

describe("useSaveCashuFromText", () => {
  it("resolves terminally when the mint reports the token already spent", async () => {
    const { save } = await setup(alreadySpent);
    const onResolved = vi.fn();

    await save("cashuBspenttoken", { onResolved });

    // Lets the message-driven auto-accept stop retrying the dead token; its
    // in-session dedup resets on reload.
    expect(onResolved).toHaveBeenCalledWith("terminal");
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
    });
    expect(onResolved).toHaveBeenCalledWith("terminal");
    expect(setStatus).not.toHaveBeenCalled();
  });
});
