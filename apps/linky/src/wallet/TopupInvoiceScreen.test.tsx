import {
  topupInvoiceAttemptAtom,
  topupInvoiceErrorAtom,
} from "@linky-fit/linky-core/state/wallet/topup";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { act } from "react";
import { expect, it } from "vitest";
import { render } from "../../test/render";
import { TopupInvoiceScreen } from "./TopupInvoiceScreen";
import { topupInvoiceRequestAtom } from "./topupInvoiceRequest";

it("offers to ask again for an invoice that failed", async () => {
  const registry = makeTestAppRegistry();
  registry.set(topupInvoiceRequestAtom, 21);
  registry.set(topupInvoiceErrorAtom, "Failed to fetch invoice");
  const view = await render(<TopupInvoiceScreen />, registry);

  const retry = [...view.querySelectorAll<HTMLElement>('[role="button"]')]
    .concat([...view.querySelectorAll("button")])
    .find((button) => button.textContent === "Try again");
  if (retry === undefined) throw new Error("no Try again button");
  await act(async () => retry.click());

  expect(registry.get(topupInvoiceAttemptAtom)).toBe(1);
});
