import * as bs from "bysquare/pay";
import { expect, it } from "vitest";
import * as B from "./bankPayment";

const kv = (s: string) =>
  Object.fromEntries(s.split("|").map((p) => p.split("=")));
const edit = (r: string, e: string) =>
  B.updateBankPaymentFields(B.parseBankPayment(r), kv(e));
const E = "bank-payment-invalid-";
const SPD =
  "SPD*1.0*ACC:CZ5855000000001265098001*AM:480.50*CC:CZK*X-VS:1234567890*MSG:Faktura";
const PIX =
  "00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-426655440000520400005303986540510.005802BR5913Fulano de Tal6008BRASILIA62070503***6304288F";
const PIX_USD =
  "00020126360014br.gov.bcb.pix0114+551199999888852040000530384054045.005802BR5903Bob6003RIO62070503***6304D462";
const PAYME =
  "https://payme.sk/2/e/PME?IBAN=SK6807200002891987426353&AM=200.30&CC=EUR&PI=%2FVS2546874464%2FSS2019568456%2FKS1118&CN=The+Best+e-shops+ltd&MSG=my+e-shop,+Kosice";
const EPC =
  "BCD\n002\n1\nSCT\nGIBAATWWXXX\nEuropean Merchant\nAT611904300234573201\nEUR89.90\nGDDS\nRF18539007547034\n\nInvoice 42";
const BS = bs.encode({
  invoiceId: "20260042",
  payments: [
    {
      amount: 123.45,
      bankAccounts: [{ bic: "TATRSKBX", iban: "SK9611000000002918599669" }],
      beneficiary: { name: "Dodávateľ s.r.o." },
      currencyCode: bs.CurrencyCode.EUR,
      paymentDueDate: "20260815",
      paymentNote: "Faktúra 42",
      type: bs.PaymentOptions.PaymentOrder,
      variableSymbol: "20260042",
    },
  ],
});
const BAD_CRC = `${PIX.slice(0, -4)}0000`;
const RAWS = [SPD, BS, PAYME, EPC, PIX];
const SPECS = [
  "spd|CZK|ACC=CZ5855000000001265098001|AM=480.50|CC=CZK|MSG=Faktura|X-VS=1234567890",
  "bysquare|EUR|ACC=SK9611000000002918599669|AM=123.45|CC=EUR|RN=Dodavatel s.r.o.|X-VS=20260042",
  "payme|EUR|ACC=SK6807200002891987426353|AM=200.30|CC=EUR|MSG=my e-shop, Kosice|RN=The Best e-shops ltd|X-KS=1118|X-SS=2019568456|X-VS=2546874464",
  "epc|EUR|ACC=AT611904300234573201|AM=89.90|BIC=GIBAATWWXXX|CC=EUR|RF=RF18539007547034",
  "pix|BRL|ACC=123e4567-e12b-12d1-a456-426655440000|AM=10.00|CC=BRL|CITY=BRASILIA|RN=Fulano de Tal",
];

it("validates IBANs and CZ/SK domestic accounts", () => {
  const ok = [
    "CZ6508000000192000145399",
    "cz65 0800 0000 1920 0014 5399",
    "SK9611000000002918599669",
  ];
  expect(ok.every(B.isValidIban)).toBe(true);
  expect(["CZ6608000000192000145399", "CZ65"].some(B.isValidIban)).toBe(false);
  const dom = [
    ["19-2000145399/0800", "CZ", "CZ6508000000192000145399"],
    ["2918599669/1100", "SK", "SK9611000000002918599669"],
    ["1234/0800", "CZ", null],
    ["18-2000145399/0800", "CZ", null],
    ["2000145399/800", "CZ", null],
  ] as const;
  for (const [a, c, x] of dom) expect(B.parseDomesticBankAccount(a, c)).toBe(x);
});

it("parses all 5 formats and rejects malformed inputs", () => {
  SPECS.forEach((spec, i) => {
    const raw = RAWS[i]!;
    const [format, c, ...rest] = spec.split("|");
    const p =
      format === "spd" ? B.parseSpdPayment(raw) : B.parseBankPayment(raw);
    expect(p).toMatchObject({
      format,
      payload: raw,
      fields: kv(rest.join("|")),
    });
    expect(B.isBankPaymentPayload(raw)).toBe(true);
    expect(B.getBankPaymentOfferCurrency(raw)).toBe(c);
  });
  const noAcc = "SPD*1.0*AM:480.50*CC:CZK";
  expect(() => B.parseSpdPayment(noAcc)).toThrow("spd-missing-account");
  const flags = [noAcc, "https://payme.sk/spoznajte-payme", BAD_CRC];
  expect(flags.map(B.isBankPaymentPayload)).toEqual([true, false, false]);
  const pm = "https://payme.sk/2/p/PME?IBAN=SK6807200002891987426353";
  const nulls = [
    "https://payme.sk/",
    "https://payme.sk/3/p/PME?IBAN=SK6807200002891987426353&CN=A",
    "https://example.com/2/p/PME?IBAN=SK6807200002891987426353&CN=A",
    "000201 some text mentioning br.gov.bcb.pix",
  ];
  for (const s of nulls) expect(B.tryParseBankPayment(s)).toBeNull();
  const bPix =
    "00020126180014br.gov.bcb.pix52040000530398658 02BR5903Bob6003RIO62070503***6304AAAA";
  for (const [r, e] of [
    ["https://payme.sk/2/p/PME?CN=Alice+Payee&AM=1", "spd-missing-account"],
    [`${pm}&AM=1,5&CN=A`, `${E}amount`],
    [BAD_CRC, `${E}pix-crc`],
    [PIX_USD, `${E}pix`],
    [bPix, `${E}pix`],
  ] as const)
    expect(() => B.parseBankPayment(r)).toThrow(e);
  const badCur = [`${pm}&AM=1&CC=USD&CN=A`, PIX_USD];
  expect(badCur.map(B.getBankPaymentOfferCurrency)).toEqual([null, null]);
});

it("re-encodes edits and rejects invalid edits", () => {
  const spdIn =
    "SPD*1.0*ACC:CZ5855000000001265098001*AM:480.50*CC:CZK*X-VS:123*CRC32:AB12CD34";
  const spdOut =
    "SPD*1.0*ACC:CZ5855000000001265098001*AM:1250.5*CC:CZK*X-VS:987*MSG:Ob%C4%9Bd %2A50%25";
  const pixOut =
    "00020126730014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-4266554400000211Cafe & bolo520400005303986540512.505802BR5913Joao da Silva6008BRASILIA62090505FAT426304F8A7";
  expect(edit(spdIn, "AM=1 250,5|MSG=Oběd *50%|X-SS=|X-VS=987")).toEqual({
    format: "spd",
    payload: spdOut,
    fields: kv(
      "ACC=CZ5855000000001265098001|AM=1250.5|CC=CZK|MSG=Oběd *50%|X-VS=987",
    ),
  });
  expect(
    edit(PIX, "AM=12,5|MSG=Café & bolo|RF=FAT42|RN=João da Silva"),
  ).toEqual({
    format: "pix",
    payload: pixOut,
    fields: kv(
      "ACC=123e4567-e12b-12d1-a456-426655440000|AM=12.50|CC=BRL|CITY=BRASILIA|MSG=Cafe & bolo|RF=FAT42|RN=Joao da Silva",
    ),
  });
  const spBad =
    "ACC= :spd-missing-account|ACC=1234/0800:account|ACC=CZ6608000000192000145399:account|BIC=GIBA:bic|AM=12,345:amount|AM=abc:amount";
  const pxBad = `RN=:recipient|RN=A name that is far too long for Pix:recipient|RF=FAT-42:reference|MSG=Ação ✓:message|MSG=${"x".repeat(60)}:pix|ACC=a b:account|ACC=:spd-missing-account|AM=1.234:amount`;
  for (const [raw, list] of [
    [SPD, spBad],
    [PIX, pxBad],
  ] as const)
    for (const item of list.split("|")) {
      const [e, code] = item.split(":");
      const msg = code!.startsWith("spd-") ? code! : `${E}${code}`;
      expect(() => edit(raw, e!)).toThrow(msg);
    }
});
