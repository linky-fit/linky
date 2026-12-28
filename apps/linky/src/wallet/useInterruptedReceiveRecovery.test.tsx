import { Schema } from "effect";
import { act, useEffect } from "react";
import { expect, it, vi } from "vitest";
import { TokenTransfer } from "@linky-fit/linkshu";
import { createTransferFixture } from "@linky-fit/linky-core/testing/cashuInventory";
import { renderIntoDocument } from "../../test/renderIntoDocument";
import { useCashuDomain } from "@linky-fit/linky-core/react/wallet/useCashuDomain";
import { useInterruptedReceiveRecovery } from "@linky-fit/linky-core/react/wallet/useInterruptedReceiveRecovery";
import type { SaveCashuFromTextOptions } from "@linky-fit/linky-core/react/wallet/useSaveCashuFromText";

const transfer = (
  tokenText: string,
  status: TokenTransfer["status"],
  error: string | null = null,
) =>
  Schema.decodeUnknownSync(TokenTransfer)(
    createTransferFixture({
      id: tokenText,
      kind: "receive",
      status,
      error,
      tokenText,
    }),
  );

const cashuTransfers = [
  transfer("cashuBinterrupted", "pending"),
  transfer(
    "cashuBoffline",
    "failed",
    JSON.stringify({ _tag: "MintUnreachable" }),
  ),
  transfer("cashuBcomplete", "done"),
  transfer(
    "cashuBrejected",
    "failed",
    JSON.stringify({ _tag: "MintRejected", code: null }),
  ),
];

it("the wallet alone retries interrupted message tokens and stops once the mint reports them spent", async () => {
  const save = vi.fn(
    async (text: string, options?: SaveCashuFromTextOptions) => {
      if (text === "cashuBinterrupted") options?.onSpent?.();
    },
  );
  const wallet: {
    retry?: ReturnType<typeof useInterruptedReceiveRecovery>;
    knownInChat?: ReturnType<typeof useCashuDomain>["isCashuTokenKnownAny"];
  } = {};
  const Probe = () => {
    const { isCashuTokenKnownAny } = useCashuDomain({
      cashuTransfers,
      walletLoaded: true,
    });
    const retry = useInterruptedReceiveRecovery(cashuTransfers, save);
    useEffect(() => {
      wallet.knownInChat = isCashuTokenKnownAny;
      wallet.retry = retry;
    }, [isCashuTokenKnownAny, retry]);
    return null;
  };

  await renderIntoDocument(<Probe />);
  expect(wallet.knownInChat?.("cashuBinterrupted")).toBe(true);
  await act(async () => {
    await wallet.retry?.();
  });
  await act(async () => {
    await wallet.retry?.();
  });
  expect(
    save.mock.calls.map(([text, options]) => [
      text,
      options?.automatic,
      options?.background,
    ]),
  ).toEqual([
    ["cashuBinterrupted", true, true],
    ["cashuBoffline", true, true],
    ["cashuBoffline", true, true],
  ]);
});
