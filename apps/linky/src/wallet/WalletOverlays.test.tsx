import { Amount, MintUrl, QuoteId } from "@linky-fit/linkshu";
import { encodeNpub } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import type {
  ConfirmedMoveResult,
  MintMove,
} from "@linky-fit/linky-core/react/wallet/useMoveMintFunds";
import type { EstimateMintMoveOutcome } from "@linky-fit/linky-core/state/wallet/moveFunds";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import type { CashuPaymentRequestMessageInfo } from "@linky-fit/linky-core/lib/paymentRequestMessage";
import {
  lightningInvoiceQuoteAtom,
  loginCommandsAtom,
  pendingCashuPaymentRequestAtom,
  pendingLightningInvoiceAtom,
  pendingLnurlAuthAtom,
  pendingLnurlWithdrawAtom,
  type LoginCommands,
  type PendingCashuPaymentRequest,
} from "@linky-fit/linky-core/state/shell/confirmations";
import type { PaymentRequestQuote } from "@linky-fit/linky-core/state/wallet/payments";
import { paidOverlayAtom } from "@linky-fit/linky-core/state/shell/paidOverlay";
import { statusAtom } from "@linky-fit/linky-core/state/shell/status";
import {
  autoswapEstimateOf,
  walletBalancesOf,
} from "@linky-fit/linky-core/testing/walletFakes";
import { walletCommandsAtom } from "@linky-fit/linky-core/state/wallet/walletCommands";
import { act } from "react";
import { describe, expect, it, vi, type Mock } from "vitest";
import { buttonNamed, byTestId, typeInto } from "../../test/dom";
import { render } from "../../test/render";
import { fakeWalletCommands } from "../../test/walletCommands";

const wallet: {
  perMint: { mint: string; amount: number }[];
  moveConfirmedMintFunds: Mock<() => Promise<ConfirmedMoveResult>>;
  priceMintMove: Mock<(move: MintMove) => Promise<EstimateMintMoveOutcome>>;
} = vi.hoisted(() => ({
  perMint: [],
  moveConfirmedMintFunds: vi.fn(),
  priceMintMove: vi.fn(),
}));
vi.mock("@linky-fit/linky-core/react/wallet/useWalletInventory", () => ({
  useWalletInventory: () => ({
    loaded: true,
    balances: { perMint: wallet.perMint },
  }),
  useWalletBalance: () => ({ cashuBalanceAfterMelt: 100 }),
}));
vi.mock("@linky-fit/linky-core/react/wallet/useMoveMintFunds", () => ({
  useMoveMintFunds: () => ({
    moveConfirmedMintFunds: wallet.moveConfirmedMintFunds,
    priceMintMove: wallet.priceMintMove,
  }),
}));

import { mintMoveOfferAtom } from "./useMintMoveOffer";
import { WalletOverlays } from "./WalletOverlays";

const INVOICE = "lnbc500n1invoice";
const quoted = {
  _tag: "Quoted",
  amount: 50,
  fee: 3,
  mint: MintUrl.make("https://mint.example"),
  quoteId: QuoteId.make("quote-1"),
  maxTotal: Amount.make(53),
} as const;

const renderInvoice = async (amountSat: number) => {
  const wallet = fakeWalletCommands();
  const registry = makeTestAppRegistry();
  registry.set(walletCommandsAtom, wallet.owner);
  registry.set(pendingLightningInvoiceAtom, {
    invoice: INVOICE,
    amountSat,
    description: "Coffee",
    expiresAtSec: null,
  });
  registry.set(lightningInvoiceQuoteAtom, {
    invoice: INVOICE,
    outcome: "pending",
  });
  await render(<WalletOverlays />, registry);
  return { registry, wallet };
};

const confirmButton = () => byTestId(document.body, "payment-confirm");

describe("WalletOverlays", () => {
  it("enables Pay while the fee is still being estimated, then shows the most it can be", async () => {
    const { registry } = await renderInvoice(50);
    expect(document.body.textContent).toContain("Estimating the fee…");
    expect(confirmButton()?.hasAttribute("disabled")).toBe(false);
    await act(async () =>
      registry.set(lightningInvoiceQuoteAtom, {
        invoice: INVOICE,
        outcome: quoted,
      }),
    );
    expect(document.body.textContent).toContain("Plus up to 3 sat in fees");
    expect(confirmButton()?.hasAttribute("disabled")).toBe(false);
  });

  it("pays when the fee could not be estimated, letting the payment ask the mint itself", async () => {
    const { registry, wallet } = await renderInvoice(50);
    await act(async () =>
      registry.set(lightningInvoiceQuoteAtom, {
        invoice: INVOICE,
        outcome: { _tag: "Failed", detail: "mint said no" },
      }),
    );
    expect(confirmButton()?.hasAttribute("disabled")).toBe(false);
    await act(async () => confirmButton()?.click());
    await act(async () => wallet.settle());
    expect(
      wallet.commands.confirmLightningInvoicePayment,
    ).toHaveBeenCalledTimes(1);
  });

  it("confirms a double-tapped invoice once", async () => {
    const { registry, wallet } = await renderInvoice(50);
    await act(async () =>
      registry.set(lightningInvoiceQuoteAtom, {
        invoice: INVOICE,
        outcome: quoted,
      }),
    );
    await act(async () => {
      confirmButton()?.click();
      confirmButton()?.click();
    });
    await act(async () => wallet.settle());
    expect(
      wallet.commands.confirmLightningInvoicePayment,
    ).toHaveBeenCalledTimes(1);
  });

  it("says why Pay is off when the wallet cannot cover the invoice", async () => {
    await renderInvoice(500);
    expect(document.body.textContent).toContain("Not enough funds.");
    expect(confirmButton()?.hasAttribute("disabled")).toBe(true);
  });

  it("raises nothing over the paid banner", async () => {
    const { registry } = await renderInvoice(50);
    await act(async () =>
      registry.set(paidOverlayAtom, {
        id: 1,
        details: null,
        phase: "sending",
        title: null,
      }),
    );
    expect(confirmButton()).toBeNull();
  });

  describe("the move into the default mint", () => {
    const move = {
      sourceMint: "https://other.example",
      targetMint: "https://default.example",
      sourceBalance: 80,
      maxFromSource: 80,
      targetBalance: 10,
    };
    const renderOffer = async (paymentSat?: number) => {
      const registry = makeTestAppRegistry();
      registry.set(mintMoveOfferAtom, {
        move,
        ...(paymentSat === undefined ? {} : { paymentSat }),
      });
      await render(<WalletOverlays />, registry);
      return registry;
    };
    /**
     * The move changed against these balances, the main mint being the
     * default; a fresh estimate of the move they call for delivers 50 sat.
     */
    const changedOver = (perMint: Record<string, number>) => {
      wallet.moveConfirmedMintFunds.mockReset();
      wallet.moveConfirmedMintFunds.mockResolvedValue({
        _tag: "Changed",
        balances: walletBalancesOf(perMint),
      });
      wallet.priceMintMove.mockReset();
      wallet.priceMintMove.mockImplementation(async (priced) => ({
        _tag: "Estimated",
        estimate: autoswapEstimateOf(priced),
      }));
    };
    const MAIN = "https://cashu.cz";

    it("moves exactly the pair and balance it named, once for a double tap", async () => {
      wallet.moveConfirmedMintFunds.mockReset();
      wallet.moveConfirmedMintFunds.mockResolvedValue({ _tag: "Moved" });
      const registry = await renderOffer();
      expect(document.body.textContent).toContain("other.example");
      expect(document.body.textContent).toContain("default.example");
      const confirm = confirmButton();
      await act(async () => {
        confirm?.click();
        confirm?.click();
      });
      expect(wallet.moveConfirmedMintFunds).toHaveBeenCalledTimes(1);
      expect(wallet.moveConfirmedMintFunds).toHaveBeenCalledWith(move);
      expect(registry.get(mintMoveOfferAtom)).toBeNull();
    });

    it("offers the move the fresh balances call for when a payment still needs one", async () => {
      // Balances on screen lag behind; the replan reads what the move saw.
      wallet.perMint = [{ mint: MAIN, amount: 10 }];
      changedOver({ [MAIN]: 60, "https://other.example": 90 });
      const registry = await renderOffer(100);
      await act(async () => confirmButton()?.click());
      expect(wallet.priceMintMove).toHaveBeenCalledWith({
        sourceMint: "https://other.example",
        targetMint: MAIN,
      });
      expect(registry.get(mintMoveOfferAtom)).toEqual({
        move: {
          sourceMint: "https://other.example",
          targetMint: MAIN,
          sourceBalance: 90,
          maxFromSource: 90,
          targetBalance: 60,
        },
        paymentSat: 100,
      });
    });

    it("closes and says so when one mint now pays the payment", async () => {
      changedOver({ [MAIN]: 120, "https://other.example": 80 });
      const registry = await renderOffer(100);
      await act(async () => confirmButton()?.click());
      expect(registry.get(mintMoveOfferAtom)).toBeNull();
      expect(registry.get(statusAtom)).toBe(
        "One mint can pay this now; confirm the payment again.",
      );
    });

    it("closes and says so when no move covers the payment any more", async () => {
      changedOver({ [MAIN]: 10, "https://other.example": 40 });
      const registry = await renderOffer(100);
      await act(async () => confirmButton()?.click());
      expect(registry.get(mintMoveOfferAtom)).toBeNull();
      expect(registry.get(statusAtom)).toBe("Not enough funds.");
    });

    it("closes with not enough funds when the fees, not the balances, stop the move", async () => {
      // 1 sat at each mint for a 2 sat payment: the balances call for the
      // same move, but its 1 sat reserve leaves nothing to arrive.
      changedOver({ [MAIN]: 1, "https://other.example": 1 });
      wallet.priceMintMove.mockResolvedValue({
        _tag: "Insufficient",
        detail: "Insufficient funds",
      });
      const registry = await renderOffer(2);
      await act(async () => confirmButton()?.click());
      expect(registry.get(mintMoveOfferAtom)).toBeNull();
      expect(registry.get(statusAtom)).toBe("Not enough funds.");
    });

    it("closes with not enough funds when the priced arrival falls short of the payment", async () => {
      // The balances still cover 100, but the move delivers only 50 of the 90.
      changedOver({ [MAIN]: 10, "https://other.example": 90 });
      const registry = await renderOffer(100);
      await act(async () => confirmButton()?.click());
      expect(registry.get(mintMoveOfferAtom)).toBeNull();
      expect(registry.get(statusAtom)).toBe("Not enough funds.");
    });

    it("offers a move asked for on its own again over the fresh balances", async () => {
      changedOver({ [MAIN]: 10, "https://other.example": 60 });
      const registry = await renderOffer();
      await act(async () => confirmButton()?.click());
      expect(registry.get(mintMoveOfferAtom)).toEqual({
        move: {
          sourceMint: "https://other.example",
          targetMint: MAIN,
          sourceBalance: 60,
          maxFromSource: 60,
          targetBalance: 10,
        },
      });
    });
  });

  describe("a payment request held for review", () => {
    const request: CashuPaymentRequestMessageInfo = {
      amount: 1_000,
      description: "coffee",
      encodedRequest: "creqA",
      lockTo: null,
      mintUrls: ["https://target.example"],
      mintsAdvisory: false,
      outsideMintFee: 0,
      preferredTransport: "nostr",
      requestId: null,
      transportNprofile: "nprofile",
      transportPostUrl: null,
      transportPubkeyHex: null,
      transportRelays: [],
      unit: "sat",
    };
    const direct: PaymentRequestQuote = {
      _tag: "Direct",
      amount: 1_000,
      fee: 4,
      mint: MintUrl.make("https://target.example"),
      methodFee: 0,
    };
    const renderRequest = async (
      overrides: Partial<PendingCashuPaymentRequest>,
    ) => {
      const wallet = fakeWalletCommands();
      const registry = makeTestAppRegistry();
      registry.set(walletCommandsAtom, wallet.owner);
      registry.set(pendingCashuPaymentRequestAtom, {
        request,
        quote: direct,
        chat: null,
        recipientDiffers: false,
        insufficientAmount: null,
        recipientName: "Alice",
        ...overrides,
      });
      await render(<WalletOverlays />, registry);
      return wallet;
    };

    it("names the payee, the paying mint, the fees and the total, and pays a double tap once", async () => {
      const wallet = await renderRequest({});
      const text = document.body.textContent ?? "";
      expect(text).toContain("Alice");
      expect(text).toContain("target.example");
      expect(text).toContain("4 sat");
      expect(text).toContain("1,004 sat");
      await act(async () => {
        confirmButton()?.click();
        confirmButton()?.click();
      });
      await act(async () => wallet.settle());
      expect(wallet.commands.confirmCashuPaymentRequest).toHaveBeenCalledTimes(
        1,
      );
    });

    it("asks before adding the mint a payment over Lightning arrives at, and warns of another payee", async () => {
      await renderRequest({
        quote: {
          _tag: "Lightning",
          amount: 1_000,
          fee: 60,
          sourceMint: MintUrl.make("https://source.example"),
          targetMint: "https://target.example",
          addsMint: true,
          moveAmount: 1_010,
        },
        recipientDiffers: true,
      });
      const text = document.body.textContent ?? "";
      expect(text).toContain("target.example");
      expect(byTestId(document.body, "payment-request-confirm")).not.toBeNull();
      expect(text.match(/Alice/g)?.length).toBeGreaterThanOrEqual(2);
    });

    describe("listing a POST endpoint and the chat contact's key", () => {
      const bob = makeIdentity();
      const chat: PendingCashuPaymentRequest["chat"] = {
        contact: {
          id: "contact-bob",
          name: "Bob",
          npub: encodeNpub(bob.pubkey),
        },
        message: {
          contactId: "contact-bob",
          content: "creqA",
          createdAtSec: 1_800_000_000,
          direction: "in",
          id: "m-1",
          pubkey: bob.pubkey,
          rumorId: "rumor-1",
          status: "sent",
          wrapId: "wrap-1",
        },
      };
      const bothTransports = {
        ...request,
        transportPostUrl: "http://pay.example/callback",
        transportPubkeyHex: bob.pubkey,
      };
      const otherRecipient = (name: string) =>
        `This payment goes to ${name}, not to the person in this chat.`;

      it("names the endpoint listed first, where the proofs go, and warns that it is not the chat's contact and not secure", async () => {
        await renderRequest({
          request: { ...bothTransports, preferredTransport: "post" },
          chat,
          recipientName: "Bob",
        });
        const text = document.body.textContent ?? "";
        expect(text).toContain("Recipient: pay.example");
        expect(text).not.toContain("Bob");
        expect(text).toContain(otherRecipient("pay.example"));
        expect(text).toContain("insecure (http) connection");
      });

      it("names the contact listed first, with no warning", async () => {
        await renderRequest({
          request: bothTransports,
          chat,
          recipientName: "Bob",
        });
        const text = document.body.textContent ?? "";
        expect(text).toContain("Recipient: Bob");
        expect(text).not.toContain("pay.example");
        expect(text).not.toContain("not to the person in this chat");
        expect(text).not.toContain("insecure (http) connection");
      });
    });

    it("takes the amount of an amountless request, and refuses the one no mint covers", async () => {
      const wallet = await renderRequest({
        request: { ...request, amount: null },
        quote: null,
        insufficientAmount: 500,
      });
      const input = byTestId<HTMLInputElement>(
        document.body,
        "payment-request-amount",
      );
      await typeInto(input, "500");
      expect(confirmButton()?.hasAttribute("disabled")).toBe(true);
      expect(document.body.textContent).toContain("Not enough funds.");
      await typeInto(input, "21");
      await act(async () => confirmButton()?.click());
      await act(async () => wallet.settle());
      expect(
        wallet.commands.enterCashuPaymentRequestAmount,
      ).toHaveBeenCalledExactlyOnceWith(21);
    });
  });

  describe("an LNURL-withdraw and an LNURL-auth login", () => {
    const withdraw = {
      amountSat: 21,
      callback: "https://faucet.example/withdraw",
      description: "Faucet",
      k1: "k1",
      maxAmountSat: 21,
      minAmountSat: 21,
      target: "lnurl1faucet",
    };

    it("receives a double-tapped withdraw once and closes it on cancel", async () => {
      const wallet = fakeWalletCommands();
      const registry = makeTestAppRegistry();
      registry.set(walletCommandsAtom, wallet.owner);
      registry.set(pendingLnurlWithdrawAtom, withdraw);
      await render(<WalletOverlays />, registry);
      expect(document.body.textContent).toContain("Faucet");
      await act(async () => {
        confirmButton()?.click();
        confirmButton()?.click();
      });
      await act(async () => wallet.settle());
      expect(wallet.commands.confirmLnurlWithdraw).toHaveBeenCalledTimes(1);
      await act(async () => buttonNamed(document.body, "Cancel")?.click());
      expect(wallet.commands.closeLnurlWithdrawConfirmation).toHaveBeenCalled();
    });

    it("signs a double-tapped login once, naming the domain", async () => {
      const login: { [K in keyof LoginCommands]: Mock<LoginCommands[K]> } = {
        closeLnurlAuthConfirmation: vi.fn(),
        closeSiteLoginConfirmation: vi.fn(),
        confirmLnurlAuth: vi.fn(async () => {}),
        confirmSiteLogin: vi.fn(async () => {}),
      };
      const registry = makeTestAppRegistry();
      registry.set(loginCommandsAtom, { read: () => login });
      registry.set(pendingLnurlAuthAtom, {
        action: "login",
        domain: "site.example",
        k1: "a".repeat(64),
        requestUrl: "https://site.example/auth",
      });
      await render(<WalletOverlays />, registry);
      expect(document.body.textContent).toContain("site.example");
      const confirm = byTestId(document.body, "login-confirm");
      await act(async () => {
        confirm?.click();
        confirm?.click();
      });
      expect(login.confirmLnurlAuth).toHaveBeenCalledTimes(1);
    });
  });
});
