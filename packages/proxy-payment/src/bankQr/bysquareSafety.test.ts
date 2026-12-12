import { base32hexnopad as b32 } from "@scure/base";
import * as bs from "bysquare/pay";
import { expect, it } from "vitest";
import * as B from "./bankPayment";

const pay = {
  amount: 12.5,
  bankAccounts: [{ iban: "SK9611000000002918599669" }],
  beneficiary: { name: "Merchant" },
  currencyCode: bs.CurrencyCode.EUR,
  type: bs.PaymentOptions.PaymentOrder,
};
const model: bs.DataModel = { payments: [pay] };

it("enforces PAY by square decoder resource bounds", () => {
  for (const [i, v, err] of [
    [1, "0", "Invalid payment count"],
    [11, "3", "Invalid bank account count"],
  ] as const) {
    const f = bs.serialize(model).split("\t");
    f[i] = v;
    expect(() => bs.deserialize(f.join("\t"))).toThrow(err);
  }
  const accs = [...pay.bankAccounts, ...pay.bankAccounts];
  const multi = bs.encode({ payments: [{ ...pay, bankAccounts: accs }, pay] });
  expect(bs.decode(multi).payments).toHaveLength(2);
  expect(bs.decode(multi).payments[0]?.bankAccounts).toHaveLength(2);
  expect(B.parseBankPayment(multi).fields["AM"]).toBe("12.5");
  const valid = bs.serialize(model);
  const max = "x".repeat(65531 - valid.length) + valid;
  expect(bs.deserialize(max).payments).toHaveLength(1);
  expect(() => bs.deserialize(`x${max}`)).toThrow("PAY payload exceeds 16-bit");
  const over = "0".repeat(4097);
  expect(() => bs.decode(over)).toThrow("PAY QR input exceeds size limit");
  expect(B.isBankPaymentPayload(over)).toBe(false);
  const z = b32.decode(bs.encode(model));
  z[2] = z[3] = 0;
  const zs = b32.encode(z);
  expect(() => bs.decode(zs)).toThrow("Invalid PAY payload length");
  expect(B.isBankPaymentPayload(zs)).toBe(false);
  const bad = b32.decode(bs.encode(model));
  const v = new DataView(bad.buffer);
  v.setUint16(2, v.getUint16(2, true) + 1, true);
  expect(() => bs.decode(b32.encode(bad))).toThrow(
    "PAY payload length mismatch",
  );
});
