import { MintUrl } from "@linky-fit/linkshu";
import { parsePubkey } from "@linky-fit/linkstr";
import type { CashuPaymentRequestMessageInfo } from "@linky-fit/linky-core/lib/paymentRequestMessage";
import {
  pendingCashuPaymentRequestAtom,
  type PendingCashuPaymentRequest,
} from "@linky-fit/linky-core/state/shell/confirmations";
import type { PaymentRequestQuote } from "@linky-fit/linky-core/state/wallet/payments";
import { walletCommandsAtom } from "@linky-fit/linky-core/state/wallet/walletCommands";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { walletBalancesOf } from "@linky-fit/linky-core/testing/walletFakes";
import { expect, it, vi } from "vitest";
import { byTestId, press } from "../../test/dom";
import { render } from "../../test/render";
import { fakeWalletCommands } from "../../test/walletCommands";
import { WalletOverlays } from "./WalletOverlays";

vi.mock(
  "@linky-fit/linky-core/react/wallet/useWalletInventory",
  async (importOriginal) => {
    const original =
      await importOriginal<
        typeof import("@linky-fit/linky-core/react/wallet/useWalletInventory")
      >();
    return {
      ...original,
      useWalletBalance: () => ({
        ...original.useWalletBalance(),
        mintBalances: walletBalancesOf({
          "https://home.example": 20_000,
          "https://other.example": 5_000,
        }).perMint,
      }),
    };
  },
);

const HOME = MintUrl.make("https://home.example");
const request: CashuPaymentRequestMessageInfo = {
  amount: 11_000,
  description: "Dinner on Friday",
  encodedRequest: "creqA",
  mintUrls: [],
  mintsAdvisory: false,
  outsideMintFee: 0,
  preferredTransport: "nostr",
  lockTo: null,
  requestId: null,
  transportNprofile: null,
  transportPostUrl: null,
  transportPubkeyHex: parsePubkey("ab".repeat(32)),
  transportRelays: [],
  unit: "sat",
};
const direct: PaymentRequestQuote = {
  _tag: "Direct",
  amount: 11_000,
  fee: 4,
  mint: HOME,
  methodFee: 0,
};
const move = (addsMint: boolean): PaymentRequestQuote => ({
  _tag: "Lightning",
  amount: 11_000,
  fee: 120,
  sourceMint: HOME,
  targetMint: "https://shop.example",
  addsMint,
  moveAmount: 11_004,
});

const setup = async (overrides: Partial<PendingCashuPaymentRequest>) => {
  const registry = makeTestAppRegistry();
  const { commands, owner } = fakeWalletCommands();
  registry.set(walletCommandsAtom, owner);
  registry.set(pendingCashuPaymentRequestAtom, {
    request,
    quote: direct,
    chat: null,
    recipientDiffers: false,
    insufficientAmount: null,
    pricingFailed: false,
    recipientName: "Alice",
    ...overrides,
  });
  await render(<WalletOverlays />, registry);
  const text =
    byTestId(document.body, "payment-request-confirm")?.textContent ?? "";
  return { commands, text };
};

it("names the recipient, the note and the most a direct payment costs, and no mint", async () => {
  const { commands, text } = await setup({});
  expect(text).toContain("Recipient: Alice");
  expect(text).toContain("Dinner on Friday");
  expect(text).toContain(
    "At most 11,004 sat, including up to 4 sat in fees. Unused fees come back.",
  );
  expect(text).not.toContain("home.example");
  expect(byTestId(document.body, "pay-mint-picker")).toBeNull();
  await press(byTestId(document.body, "payment-confirm"));
  expect(commands.confirmCashuPaymentRequest).toHaveBeenCalledOnce();
});

it("says the wallet is short before the payee's note", async () => {
  const { text } = await setup({
    quote: null,
    insufficientAmount: request.amount,
  });
  expect(text).toMatch(/Not enough funds\..*Dinner on Friday/);
});

it("claims no fees for a payment without any", async () => {
  const { text } = await setup({ quote: { ...direct, fee: 0 } });
  expect(text).not.toContain("fees");
});

it.each([true, false])(
  "explains a move between mints once (adds the mint: %s)",
  async (addsMint) => {
    const { text } = await setup({ quote: move(addsMint) });
    expect(text.split("shop.example")).toHaveLength(2);
    expect(text.split("home.example")).toHaveLength(2);
    expect(text.includes("adds it to your mints")).toBe(addsMint);
    expect(text).toContain("At most 11,120 sat");
    expect(byTestId(document.body, "pay-mint-picker")).toBeNull();
  },
);
