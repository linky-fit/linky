import {
  Amount,
  CurrencyUnit,
  DeferredReceiveResult,
  MintUrl,
  OperationId,
  ReceiveReceipt,
  TokenText,
} from "@linky-fit/linkshu";
import { useDeferredReceiveRetry } from "@linky-fit/linky-core/react/wallet/useDeferredReceiveRetry";
import type { ResumeDeferredCashuReceives } from "@linky-fit/linky-core/state/linkshu/commands";
import { makeWalletOps } from "@linky-fit/linky-core/state/wallet/opQueue";
import { expect, it, vi } from "vitest";
import { NO_RECONNECT } from "../../test/networkReady";
import { renderIntoDocument } from "../../test/renderIntoDocument";

it("records a late token under the sender and request of its message while the pass goes on", async () => {
  const token = TokenText.make("cashuBfromAlice");
  const fields = {
    mint: MintUrl.make("https://mint.example"),
    unit: CurrencyUnit.make("sat"),
    amount: Amount.make(21),
  };
  const result = new DeferredReceiveResult({
    ...fields,
    operationId: OperationId.make("deferral"),
    tokenText: token,
    status: "received",
    receipt: new ReceiveReceipt({
      ...fields,
      operationId: OperationId.make("receive"),
      tokenText: TokenText.make("cashuBresigned"),
    }),
  });
  const logPaymentEvent = vi.fn();
  const { runQueuedTask } = makeWalletOps(() => {});
  const resume: ResumeDeferredCashuReceives = (onResult) => {
    onResult(result);
    return new Promise(() => {});
  };

  const Probe = (): null => {
    useDeferredReceiveRetry({
      deferredCount: 0,
      retryInterrupted: null,
      findTokenSource: (text) =>
        text === token
          ? {
              contactId: "alice",
              note: "Tickets",
              requestId: "request-1",
            }
          : null,
      formatDisplayedAmountParts: () => ({
        amountText: "21",
        approxPrefix: "",
        unitLabel: "sat",
      }),
      isMintDeleted: () => false,
      logPaymentEvent,
      mintInfoByUrl: new Map(),
      onlineReady: true,
      refreshMintInfo: async () => undefined,
      rememberCashuTokenKnown: () => undefined,
      resumeDeferredCashuReceives: resume,
      runQueued: runQueuedTask,
      showPaidOverlay: () => undefined,
      subscribeReconnect: NO_RECONNECT,
      t: (key) => key,
      touchMintInfo: () => undefined,
    });
    return null;
  };
  await renderIntoDocument(<Probe />);

  await vi.waitFor(() =>
    expect(logPaymentEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        contactId: "alice",
        note: "Tickets",
        details: expect.objectContaining({ requestId: "request-1" }),
      }),
    ),
  );
});
