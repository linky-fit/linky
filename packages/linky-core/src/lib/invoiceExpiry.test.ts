import { expect, it } from "vitest";
import { isInvoiceExpired } from "./invoiceExpiry";

it("calls an invoice expired only a minute after its expiry", () => {
  expect(isInvoiceExpired(1_000, 999)).toBe(false);
  expect(isInvoiceExpired(1_000, 1_059)).toBe(false);
  expect(isInvoiceExpired(1_000, 1_060)).toBe(true);
  expect(isInvoiceExpired(null, 1_060)).toBe(false);
});
