import { base32hexnopad } from "@scure/base";
import {
  CurrencyCode,
  decode,
  deserialize,
  encode,
  PaymentOptions,
  serialize,
  type DataModel,
} from "bysquare/pay";
import { describe, expect, it } from "vitest";
import { isBankPaymentPayload, parseBankPayment } from "./bankPayment";

const model: DataModel = {
  payments: [
    {
      amount: 12.5,
      bankAccounts: [{ iban: "SK9611000000002918599669" }],
      beneficiary: { name: "Merchant" },
      currencyCode: CurrencyCode.EUR,
      type: PaymentOptions.PaymentOrder,
    },
  ],
};

const replaceField = (index: number, value: string): string => {
  const fields = serialize(model).split("\t");
  fields[index] = value;
  return fields.join("\t");
};

describe("PAY by square decoder resource bounds", () => {
  it("rejects unsupported payment and bank account counts before the loop", () => {
    expect(() => deserialize(replaceField(1, "0"))).toThrow(
      "Invalid payment count",
    );
    expect(() => deserialize(replaceField(11, "3"))).toThrow(
      "Invalid bank account count",
    );
  });

  it("decodes complete batches but never presents them as a single payment", () => {
    const first = model.payments[0];
    if (!first) throw new Error("missing fixture payment");
    const orders = encode({ payments: [first, { ...first, amount: 21 }] });
    const accounts = encode({
      payments: [
        {
          ...first,
          bankAccounts: [...first.bankAccounts, ...first.bankAccounts],
        },
      ],
    });
    expect(decode(orders).payments).toHaveLength(2);
    expect(decode(accounts).payments[0]?.bankAccounts).toHaveLength(2);
    for (const payload of [orders, accounts]) {
      expect(() => parseBankPayment(payload)).toThrow(
        "bank-payment-unsupported-bysquare-type",
      );
    }
  });

  it("bounds the intermediate text before splitting it into fields", () => {
    const valid = serialize(model);
    const maximum = "x".repeat(65531 - valid.length) + valid;
    expect(deserialize(maximum).payments).toHaveLength(1);
    expect(() => deserialize("x" + maximum)).toThrow(
      "PAY payload exceeds 16-bit length",
    );
  });

  it("bounds encoded input before base32 allocation", () => {
    expect(() => decode("0".repeat(4097))).toThrow(
      "PAY QR input exceeds size limit",
    );
    expect(isBankPaymentPayload("0".repeat(4097))).toBe(false);
  });

  it("rejects a header length that is zero or differs from the decompressed size", () => {
    const bytes = base32hexnopad.decode(encode(model));
    const view = new DataView(bytes.buffer);
    const length = view.getUint16(2, true);
    view.setUint16(2, 0, true);
    expect(() => decode(base32hexnopad.encode(bytes))).toThrow(
      "Invalid PAY payload length",
    );
    view.setUint16(2, length + 1, true);
    expect(() => decode(base32hexnopad.encode(bytes))).toThrow(
      "PAY payload length mismatch",
    );
  });
});
