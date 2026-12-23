import type { ReviewToken } from "@linky-fit/linky-core/state/wallet/mintTrust";
import { createStoredProofFixture } from "@linky-fit/linky-core/testing/cashuInventory";
import { act } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { render } from "../../../test/render";
import { ReceiveReview } from "./ReceiveReview";

const NEW = "https://new.example";
const MAIN = "https://main.example";

const mocks = vi.hoisted(() => {
  return {
    setRule: vi.fn(async () => true),
    swap: vi.fn(),
    setDismissed: vi.fn(async () => true),
  };
});

vi.mock("./useTrustReceivedMint", () => ({
  useTrustReceivedMint: () => ({
    trusted: ["https://main.example"],
    trust: vi.fn(),
    ready: true,
  }),
}));
vi.mock("@linky-fit/linky-core/react/wallet/useMintTrust", () => ({
  useMintSwapRules: () => ({ setRule: mocks.setRule }),
  useReceiptSwap: () => ({ rules: [], swap: mocks.swap }),
  useSetPaymentDismissed: () => mocks.setDismissed,
}));
vi.mock("@linky-fit/linky-core/react/wallet/useDefaultMint", () => ({
  useDefaultMintUrl: () => "https://main.example",
}));
vi.mock("@linky-fit/linky-core/react/contacts/useDisplayContacts", () => ({
  useDisplayContacts: () => ({
    displayContactById: new Map(),
  }),
}));
vi.mock("./useMintPicker", () => ({ useMintPicker: () => ({}) }));
vi.mock("./MintNewScreen", () => ({ MintPicker: () => null }));
vi.mock("./MintInformation", () => ({ MintInfoDisclosure: () => null }));
vi.mock("./MintParts", () => ({
  MintIcon: () => null,
  MintRow: () => null,
}));

const payment = (
  id: string,
  amount: number,
  input: Partial<ReviewToken> = {},
): ReviewToken => ({
  id: null,
  mint: NEW,
  amount,
  unit: "sat",
  proofIds: [createStoredProofFixture({ id }).id],
  contactId: null,
  ...input,
});

const all = (testId: string) =>
  Array.from(
    document.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`),
  );
const tap = (testId: string) => act(async () => all(testId)[0]?.click());

beforeEach(() => {
  vi.clearAllMocks();
  mocks.swap.mockResolvedValue(null);
});

it("swaps each sat payment on its own and stays open when one fails", async () => {
  const payments = [payment("a", 62), payment("b", 1), payment("c", 8)];
  mocks.swap.mockImplementation(async (item: ReviewToken) =>
    item.amount === 1 ? "This token cannot cover the fees." : null,
  );
  const close = vi.fn();
  await render(
    <ReceiveReview
      mint={NEW}
      payments={[...payments, payment("d", 5, { unit: "usd" })]}
      close={close}
    />,
  );
  await tap("mint-swap");
  expect(mocks.setRule).toHaveBeenCalledOnce();
  expect(mocks.swap.mock.calls).toEqual(
    payments.map((item) => [item, MAIN, false]),
  );
  expect(close).not.toHaveBeenCalled();
});

it("dismisses only the payments whose swap failed and says how much that is", async () => {
  const failed = payment("b", 1, { swapFailed: true });
  const close = vi.fn();
  await render(
    <ReceiveReview
      mint={NEW}
      payments={[payment("a", 62), failed]}
      close={close}
    />,
  );
  await tap("mint-dismiss-payment");
  expect(mocks.setDismissed.mock.calls).toEqual([[failed, true]]);
  expect(close).toHaveBeenCalledOnce();
});
