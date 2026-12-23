import type { ReviewToken } from "@linky-fit/linky-core/state/wallet/mintTrust";
import { reviewTokenAtom } from "@linky-fit/linky-core/state/wallet/mintTrust";
import { createStoredProofFixture } from "@linky-fit/linky-core/testing/cashuInventory";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { act, useState } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { render, unmountAll } from "../../../test/render";
import { ReceiveReview } from "./ReceiveReview";
import { UntrustedPayments } from "./UntrustedPayments";

const NEW = "https://new.example";
const OTHER = "https://other.example";
const MAIN = "https://main.example";

const mocks = vi.hoisted(() => {
  const receipts: ReviewToken[] = [];
  return {
    receipts,
    trust: vi.fn(async () => true),
    setRule: vi.fn(async () => true),
    swap: vi.fn(),
    setDismissed: vi.fn(async () => true),
  };
});

vi.mock(
  "@linky-fit/linky-core/state/wallet/untrustedReceipts",
  async (load) => {
    const { Atom } = await import("effect/reactivity");
    return {
      ...(await load<object>()),
      untrustedReceiptsAtom: Atom.readable(() => ({
        receipts: mocks.receipts,
        otherFunds: [],
      })),
    };
  },
);
vi.mock("./useTrustReceivedMint", () => ({
  useTrustReceivedMint: () => ({
    trusted: ["https://main.example"],
    trust: mocks.trust,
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
    displayContactById: new Map([
      ["alice", { name: "Alice", npub: null }],
      ["bob", { name: "Bob", npub: null, isUnknownContact: true }],
    ]),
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
const tap = (testId: string, index = 0) =>
  act(async () => all(testId)[index]?.click());

beforeEach(() => {
  vi.clearAllMocks();
  mocks.swap.mockResolvedValue(null);
});

it("asks once per new mint with the summed amount and names every sender", async () => {
  const large = payment("large", 62, { contactId: "alice" });
  const small = payment("small", 1);
  mocks.receipts = [large, payment("other", 5, { mint: OTHER }), small];
  const registry = makeTestAppRegistry();
  const view = await render(<UntrustedPayments preview />, registry);

  expect(view.textContent).not.toContain("Payments from new mints");
  expect(
    all("review-payment").map((row) => row.getAttribute("aria-label")),
  ).toEqual(["Alice, Unknown · new.example · 63 sat", "other.example · 5 sat"]);

  await tap("review-payment");
  expect(registry.get(reviewTokenAtom)).toEqual({
    mint: NEW,
    payments: [large, small],
  });
  await tap("mint-quick-trust");
  expect(mocks.trust.mock.calls).toEqual([[NEW]]);
});

it("credits a sender only when the whole amount is theirs", async () => {
  mocks.receipts = [
    payment("a", 62, { contactId: "bob" }),
    payment("b", 1, { contactId: "bob" }),
  ];
  await render(<UntrustedPayments preview />);
  expect(all("review-payment")[0]?.getAttribute("aria-label")).toBe(
    "Bob · Not in your contacts · new.example · 63 sat",
  );
});

it("splits the reviewed total between its senders", async () => {
  const payments = [
    payment("a", 62, { contactId: "alice" }),
    payment("b", 8, { contactId: "bob" }),
    payment("c", 2, { contactId: "alice" }),
    payment("d", 1),
  ];
  await render(
    <ReceiveReview mint={NEW} payments={payments} close={vi.fn()} />,
  );
  expect(document.body.textContent).toContain("73 sat");
  expect(document.body.textContent).not.toContain("sent you");
  expect(all("mint-review-sender").map((row) => row.textContent)).toEqual([
    expect.stringMatching(/Alice64 sat$/),
    expect.stringMatching(/Bob\?8 sat$/),
    expect.stringMatching(/Unknown1 sat$/),
  ]);
});

it("swaps each payment on its own and stays open when one fails", async () => {
  const payments = [payment("a", 62), payment("b", 1), payment("c", 8)];
  mocks.swap.mockImplementation(async (item: ReviewToken) =>
    item.amount === 1 ? "This token cannot cover the fees." : null,
  );
  const close = vi.fn();
  await render(<ReceiveReview mint={NEW} payments={payments} close={close} />);
  await tap("mint-swap");
  expect(mocks.setRule).toHaveBeenCalledOnce();
  expect(mocks.swap.mock.calls).toEqual(
    payments.map((item) => [item, MAIN, false]),
  );
  expect(document.body.textContent).toContain(
    "This token cannot cover the fees.",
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
  expect(all("mint-dismiss-payment")[0]?.textContent).toBe(
    "Dismiss payment · 1 sat",
  );
  await tap("mint-dismiss-payment");
  expect(mocks.setDismissed.mock.calls).toEqual([[failed, true]]);
  expect(close).toHaveBeenCalledOnce();
});

it("explains that a mixed review swaps only its sats", async () => {
  const sat = payment("a", 62);
  await render(
    <ReceiveReview
      mint={NEW}
      payments={[sat, payment("b", 5, { unit: "usd" })]}
      close={vi.fn()}
    />,
  );
  expect(document.body.textContent).toContain(
    "Only sat tokens can move between mints.",
  );
  await tap("mint-swap");
  expect(mocks.swap.mock.calls).toEqual([[sat, MAIN, false]]);
});

it("closes once nothing waits, but shows how its own swap failed first", async () => {
  let fail: (problem: string) => void = () => {};
  mocks.swap.mockReturnValue(
    new Promise<string>((resolve) => {
      fail = resolve;
    }),
  );
  const close = vi.fn();
  const waiting = [payment("a", 62)];
  const settled: ReviewToken[] = [];
  function Review() {
    const [payments, setPayments] = useState(waiting);
    return (
      <>
        <button data-testid="settle" onClick={() => setPayments(settled)} />
        <ReceiveReview mint={NEW} payments={payments} close={close} />
      </>
    );
  }
  await render(<Review />);
  await tap("mint-swap");
  await tap("settle");
  expect(close).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("62 sat");
  await act(async () => fail("Swap failed."));
  expect(close).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("Swap failed.");

  await unmountAll();
  await render(<Review />);
  await tap("settle");
  expect(close).toHaveBeenCalledOnce();
});
