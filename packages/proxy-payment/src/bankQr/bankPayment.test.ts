import { describe, expect, it } from "vitest";
import { CurrencyCode, encode, PaymentOptions } from "bysquare/pay";
import {
  getBankPaymentOfferCurrency,
  isBankPaymentPayload,
  parseBankPayment,
  parseSpdPayment,
  tryParseBankPayment,
  updateBankPaymentFields,
} from "./bankPayment";

describe("spdPayment", () => {
  it("parses Czech SPD payment fields", () => {
    const payment = parseSpdPayment(
      "SPD*1.0*ACC:CZ5855000000001265098001*AM:480.50*CC:CZK*X-VS:1234567890*MSG:Faktura",
    );

    expect(payment.payload).toBe(
      "SPD*1.0*ACC:CZ5855000000001265098001*AM:480.50*CC:CZK*X-VS:1234567890*MSG:Faktura",
    );
    expect(payment.fields["ACC"]).toBe("CZ5855000000001265098001");
    expect(payment.fields["AM"]).toBe("480.50");
    expect(payment.fields["CC"]).toBe("CZK");
    expect(payment.fields["X-VS"]).toBe("1234567890");
    expect(payment.fields["MSG"]).toBe("Faktura");
  });

  it("rejects SPD payments without a recipient account", () => {
    expect(() => parseSpdPayment("SPD*1.0*AM:480.50*CC:CZK")).toThrow(
      "spd-missing-account",
    );
    expect(isBankPaymentPayload("SPD*1.0*AM:480.50*CC:CZK")).toBe(true);
  });

  it("decodes Slovak PAY by square euro payments", () => {
    const payload = encode({
      invoiceId: "20260042",
      payments: [
        {
          amount: 123.45,
          bankAccounts: [{ bic: "TATRSKBX", iban: "SK9611000000002918599669" }],
          beneficiary: { name: "Dodávateľ s.r.o." },
          currencyCode: CurrencyCode.EUR,
          paymentDueDate: "20260815",
          paymentNote: "Faktúra 42",
          type: PaymentOptions.PaymentOrder,
          variableSymbol: "20260042",
        },
      ],
    });

    const payment = parseBankPayment(payload);

    expect(payment.format).toBe("bysquare");
    expect(payment.payload).toBe(payload);
    expect(payment.fields["ACC"]).toBe("SK9611000000002918599669");
    expect(payment.fields["AM"]).toBe("123.45");
    expect(payment.fields["CC"]).toBe("EUR");
    expect(payment.fields["RN"]).toBe("Dodavatel s.r.o.");
    expect(payment.fields["X-VS"]).toBe("20260042");
    expect(getBankPaymentOfferCurrency(payload)).toBe("EUR");
  });

  it("parses payme.sk version 2 links with Slovak payment symbols", () => {
    const payload =
      "https://payme.sk/2/e/PME?IBAN=SK6807200002891987426353&AM=200.30&CC=EUR&PI=%2FVS2546874464%2FSS2019568456%2FKS1118&CN=The+Best+e-shops+ltd&MSG=my+e-shop,+Kosice";

    const payment = parseBankPayment(payload);

    expect(payment.format).toBe("payme");
    expect(payment.payload).toBe(payload);
    expect(payment.fields).toEqual({
      ACC: "SK6807200002891987426353",
      AM: "200.30",
      CC: "EUR",
      MSG: "my e-shop, Kosice",
      RN: "The Best e-shops ltd",
      "X-KS": "1118",
      "X-SS": "2019568456",
      "X-VS": "2546874464",
    });
    expect(isBankPaymentPayload(payload)).toBe(true);
    expect(getBankPaymentOfferCurrency(payload)).toBe("EUR");
  });

  it("rejects payme links that are not payment links or carry bad data", () => {
    expect(tryParseBankPayment("https://payme.sk/")).toBeNull();
    expect(isBankPaymentPayload("https://payme.sk/spoznajte-payme")).toBe(
      false,
    );
    expect(
      tryParseBankPayment(
        "https://payme.sk/3/p/PME?IBAN=SK6807200002891987426353&CN=A",
      ),
    ).toBeNull();
    expect(
      tryParseBankPayment(
        "https://example.com/2/p/PME?IBAN=SK6807200002891987426353&CN=A",
      ),
    ).toBeNull();
    expect(() =>
      parseBankPayment("https://payme.sk/2/p/PME?CN=Alice+Payee&AM=1"),
    ).toThrow("spd-missing-account");
    expect(() =>
      parseBankPayment(
        "https://payme.sk/2/p/PME?IBAN=SK6807200002891987426353&AM=1,5&CN=A",
      ),
    ).toThrow("bank-payment-invalid-amount");
    expect(
      getBankPaymentOfferCurrency(
        "https://payme.sk/2/p/PME?IBAN=SK6807200002891987426353&AM=1&CC=USD&CN=A",
      ),
    ).toBeNull();
  });

  it("parses European Payments Council SEPA QR payments", () => {
    const payload = [
      "BCD",
      "002",
      "1",
      "SCT",
      "GIBAATWWXXX",
      "European Merchant",
      "AT611904300234573201",
      "EUR89.90",
      "GDDS",
      "RF18539007547034",
      "",
      "Invoice 42",
    ].join("\n");

    const payment = parseBankPayment(payload);

    expect(payment.format).toBe("epc");
    expect(payment.fields["ACC"]).toBe("AT611904300234573201");
    expect(payment.fields["AM"]).toBe("89.90");
    expect(payment.fields["BIC"]).toBe("GIBAATWWXXX");
    expect(payment.fields["CC"]).toBe("EUR");
    expect(payment.fields["RF"]).toBe("RF18539007547034");
    expect(getBankPaymentOfferCurrency(payload)).toBe("EUR");
  });

  it("re-encodes edited SPD fields, escapes reserved characters and drops CRC32", () => {
    const payment = parseBankPayment(
      "SPD*1.0*ACC:CZ5855000000001265098001*AM:480.50*CC:CZK*X-VS:123*CRC32:AB12CD34",
    );

    const updated = updateBankPaymentFields(payment, {
      AM: "1 250,5",
      MSG: "Oběd *50%",
      "X-SS": "",
      "X-VS": "987",
    });

    expect(updated.format).toBe("spd");
    expect(updated.payload).toBe(
      "SPD*1.0*ACC:CZ5855000000001265098001*AM:1250.5*CC:CZK*X-VS:987*MSG:Ob%C4%9Bd %2A50%25",
    );
    expect(updated.fields["AM"]).toBe("1250.5");
    expect(updated.fields["MSG"]).toBe("Oběd *50%");
    expect(updated.fields["X-VS"]).toBe("987");
    expect(updated.fields["CRC32"]).toBeUndefined();
  });

  it("rejects edits that remove or break the account, BIC or amount", () => {
    const payment = parseBankPayment(
      "SPD*1.0*ACC:CZ5855000000001265098001*AM:480*CC:CZK",
    );

    expect(() => updateBankPaymentFields(payment, { ACC: " " })).toThrow(
      "spd-missing-account",
    );
    expect(() =>
      updateBankPaymentFields(payment, { ACC: "1234/0800" }),
    ).toThrow("bank-payment-invalid-account");
    expect(() =>
      updateBankPaymentFields(payment, { ACC: "CZ6608000000192000145399" }),
    ).toThrow("bank-payment-invalid-account");
    expect(() => updateBankPaymentFields(payment, { BIC: "GIBA" })).toThrow(
      "bank-payment-invalid-bic",
    );
    expect(() => updateBankPaymentFields(payment, { AM: "12,345" })).toThrow(
      "bank-payment-invalid-amount",
    );
    expect(() => updateBankPaymentFields(payment, { AM: "abc" })).toThrow(
      "bank-payment-invalid-amount",
    );
  });
});

// Payloads follow the Pix "BR Code" layout (EMV tags, CRC-16/CCITT-FALSE).
const PIX_STATIC =
  "00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-426655440000520400005303986540510.005802BR5913Fulano de Tal6008BRASILIA62070503***6304288F";
const PIX_USD =
  "00020126360014br.gov.bcb.pix0114+551199999888852040000530384054045.005802BR5903Bob6003RIO62070503***6304D462";

describe("pixPayment", () => {
  it("parses a static Pix code with a random key", () => {
    const payment = parseBankPayment(PIX_STATIC);

    expect(payment.format).toBe("pix");
    expect(payment.payload).toBe(PIX_STATIC);
    expect(payment.fields).toEqual({
      ACC: "123e4567-e12b-12d1-a456-426655440000",
      AM: "10.00",
      CC: "BRL",
      CITY: "BRASILIA",
      RN: "Fulano de Tal",
    });
    expect(isBankPaymentPayload(PIX_STATIC)).toBe(true);
    expect(getBankPaymentOfferCurrency(PIX_STATIC)).toBe("BRL");
  });

  it("rejects a wrong CRC, a foreign currency, a missing key and malformed tags", () => {
    const wrongCrc = `${PIX_STATIC.slice(0, -4)}0000`;
    expect(() => parseBankPayment(wrongCrc)).toThrow(
      "bank-payment-invalid-pix-crc",
    );
    expect(isBankPaymentPayload(wrongCrc)).toBe(false);
    expect(() => parseBankPayment(PIX_USD)).toThrow("bank-payment-invalid-pix");
    expect(() =>
      parseBankPayment(
        "00020126180014br.gov.bcb.pix52040000530398658 02BR5903Bob6003RIO62070503***6304AAAA",
      ),
    ).toThrow("bank-payment-invalid-pix");
    expect(
      tryParseBankPayment("000201 some text mentioning br.gov.bcb.pix"),
    ).toBeNull();
    expect(getBankPaymentOfferCurrency(PIX_USD)).toBeNull();
  });

  it("rejects CRC-valid Pix codes with competing destinations or transaction references", () => {
    const keyAndUrl =
      "00020126610014br.gov.bcb.pix0115bob@example.com2520pix.example.org/test520400005303986540510.005802BR5903Bob6003RIO62070503ABC6304C6C9";
    const twoReferences =
      "00020126370014br.gov.bcb.pix0115bob@example.com520400005303986540510.005802BR5903Bob6003RIO62140503ABC0503DEF63044284";
    for (const payload of [keyAndUrl, twoReferences]) {
      expect(() => parseBankPayment(payload)).toThrow(
        /^bank-payment-invalid-pix$/,
      );
    }
  });

  it("keeps dynamic and combined Pix codes scannable but out of fixed-price offers", () => {
    const dynamic =
      "00020126420014br.gov.bcb.pix2520pix.example.org/test520400005303986540510.005802BR5903Bob6003RIO62070503ABC63040C2D";
    const combined =
      "00020126370014br.gov.bcb.pix0115bob@example.com520400005303986540510.005802BR5903Bob6003RIO62070503ABC80430014br.gov.bcb.pix2521pix.example.org/recur630458B1";
    for (const payload of [dynamic, combined]) {
      expect(parseBankPayment(payload).fields["AM"]).toBe("10.00");
      expect(getBankPaymentOfferCurrency(payload)).toBeNull();
      expect(tryParseBankPayment(payload, "offer")).toBeNull();
    }
  });

  it("re-encodes edits with fresh lengths and CRC, cents and a txid", () => {
    const payment = parseBankPayment(PIX_STATIC);

    const updated = updateBankPaymentFields(payment, {
      AM: "12,5",
      MSG: "Café & bolo",
      RF: "FAT42",
      RN: "João da Silva",
    });

    expect(updated.format).toBe("pix");
    expect(updated.payload).toBe(
      "00020126730014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-4266554400000211Cafe & bolo520400005303986540512.505802BR5913Joao da Silva6008BRASILIA62090505FAT426304F8A7",
    );
    expect(updated.fields).toEqual({
      ACC: "123e4567-e12b-12d1-a456-426655440000",
      AM: "12.50",
      CC: "BRL",
      CITY: "BRASILIA",
      MSG: "Cafe & bolo",
      RF: "FAT42",
      RN: "Joao da Silva",
    });
  });

  it("rejects edits a Pix code cannot carry", () => {
    const payment = parseBankPayment(PIX_STATIC);

    expect(() => updateBankPaymentFields(payment, { RN: "" })).toThrow(
      "bank-payment-invalid-recipient",
    );
    expect(() =>
      updateBankPaymentFields(payment, {
        RN: "A name that is far too long for Pix",
      }),
    ).toThrow("bank-payment-invalid-recipient");
    expect(() => updateBankPaymentFields(payment, { RF: "FAT-42" })).toThrow(
      "bank-payment-invalid-reference",
    );
    expect(() => updateBankPaymentFields(payment, { MSG: "Ação ✓" })).toThrow(
      "bank-payment-invalid-message",
    );
    expect(() =>
      updateBankPaymentFields(payment, { MSG: "x".repeat(60) }),
    ).toThrow("bank-payment-invalid-pix");
    expect(() => updateBankPaymentFields(payment, { ACC: "a b" })).toThrow(
      "bank-payment-invalid-account",
    );
    expect(() => updateBankPaymentFields(payment, { ACC: "" })).toThrow(
      "spd-missing-account",
    );
    expect(() => updateBankPaymentFields(payment, { AM: "1.234" })).toThrow(
      "bank-payment-invalid-amount",
    );
  });
});
