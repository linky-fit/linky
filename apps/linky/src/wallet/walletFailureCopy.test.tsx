import {
  Amount,
  Bolt11Invoice,
  MintUrl,
  QuoteId,
  TopupQuote,
} from "@linky-fit/linkshu";
import { useLnurlWithdraw } from "@linky-fit/linky-core/react/wallet/useLnurlWithdraw";
import {
  useTokenRecovery,
  useWalletTokens,
} from "@linky-fit/linky-core/react/wallet/useWalletTokens";
import { pendingLnurlWithdrawAtom } from "@linky-fit/linky-core/state/shell/confirmations";
import { toastsAtom } from "@linky-fit/linky-core/state/shell/toasts";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { makeLightningInvoice } from "@linky-fit/linky-core/testing/lightningInvoice";
import { createId } from "@linky-fit/linksync";
import { Result } from "effect";
import { act, useEffect } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { render } from "../../test/render";

const NOT_READY = "Your wallet isn't ready yet";
const MINT = "https://mint.example";

afterEach(() => void vi.unstubAllGlobals());

/** Renders `useHook` and returns what it last returned. */
const renderHook = async <A,>(
  useHook: () => A,
  registry = makeTestAppRegistry(),
) => {
  const seen: { current: A | null } = { current: null };
  const Probe = () => {
    const value = useHook();
    useEffect(() => {
      seen.current = value;
    });
    return null;
  };
  await render(<Probe />, registry);
  if (seen.current === null) throw new Error("hook did not render");
  return seen.current;
};

it("says the wallet is still loading instead of calling the keys missing", async () => {
  const registry = makeTestAppRegistry();
  const toast = () => registry.get(toastsAtom).at(-1)?.message;
  const tokens = await renderHook(
    () =>
      useWalletTokens({
        leaveToWallet: vi.fn(),
        openContacts: vi.fn(),
        openToken: vi.fn(),
      }),
    registry,
  );
  await act(() => tokens.reclaimCashuTransfer(createId<"CashuOperation">()));
  expect(toast()).toContain(NOT_READY);
});

it("says the wallet is still loading when a restore starts too early", async () => {
  const registry = makeTestAppRegistry();
  const recovery = await renderHook(
    () =>
      useTokenRecovery({
        allowTestMints: false,
        defaultMintUrl: MINT,
        isMintDeleted: () => false,
        mainMintUrl: MINT,
        mintInfoDeduped: [],
        readSeenMints: () => [],
        recoverEnvelopes: async () => {},
        rememberSeenMint: vi.fn(),
        walletMints: [],
      }),
    registry,
  );
  await act(() => recovery.restoreMissingTokens());
  expect(registry.get(toastsAtom).at(-1)?.message).toContain(NOT_READY);
});

it("does not repeat a withdrawal service's error", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({ status: "ERROR", reason: "k1 already used" }),
    ),
  );
  const registry = makeTestAppRegistry();
  registry.set(pendingLnurlWithdrawAtom, {
    amountSat: 100,
    callback: "https://service.example/callback",
    description: null,
    k1: "ab",
    maxAmountSat: 100,
    minAmountSat: 100,
    target: "service.example",
  });
  const setStatus = vi.fn();
  const withdraw = await renderHook(
    () =>
      useLnurlWithdraw({
        defaultMintUrl: MINT,
        setStatus,
        startBackgroundTopup: async () =>
          Result.succeed(
            new TopupQuote({
              amount: Amount.make(100),
              expiresAt: null,
              invoice: Bolt11Invoice.make(makeLightningInvoice()),
              locked: false,
              mint: MintUrl.make(MINT),
              quoteId: QuoteId.make("quote"),
            }),
          ),
        t: (key) => key,
      }),
    registry,
  );
  await act(() => withdraw.confirmLnurlWithdraw());
  expect(setStatus).toHaveBeenLastCalledWith("lnurlWithdrawFailed");
});
