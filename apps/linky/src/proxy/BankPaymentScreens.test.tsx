import type { ContactRowLike } from "@linky-fit/linky-core/types/appTypes";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { Redirect, router } from "expo-router";
import { act } from "react";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { buttonNamed, byTestId, press, typeInto } from "../../test/dom";
import { render } from "../../test/render";
import { translations } from "@linky-fit/linky-core/i18n/index";

const t = (key: keyof typeof translations.en) => translations.en[key];

type Request = (args: {
  amountSat: unknown;
  contacts: readonly ContactRowLike[];
  spdPayload?: unknown;
}) => Promise<{ chatId: string; offerId: string } | null>;

const fake: {
  contacts: ContactRowLike[];
  request: Mock<Request>;
  locksAcrossTabs: boolean;
} = vi.hoisted(() => ({
  contacts: [],
  request: vi.fn(),
  locksAcrossTabs: true,
}));

vi.mock("../platform/bankPaymentOfferStorage", () => ({
  bankPaymentOfferStorage: { canLockAcrossTabs: () => fake.locksAcrossTabs },
}));

vi.mock("@linky-fit/linky-core/react/wallet/useWalletInventory", () => ({
  useWalletInventory: () => ({ loaded: true, balances: { perMint: [] } }),
  useWalletBalance: () => ({
    canPayWithCashu: true,
    cashuBalance: 1_000_000,
    cashuBalanceAfterMelt: 1_000_000,
    cashuIsBusy: false,
  }),
}));
vi.mock(
  "@linky-fit/linky-core/react/contacts/useBankPaymentOfferContacts",
  () => ({ useBankPaymentOfferContacts: () => fake.contacts }),
);
vi.mock(
  "@linky-fit/linky-core/react/messages/useBankPaymentOffers",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@linky-fit/linky-core/react/messages/useBankPaymentOffers")
    >()),
    useBankOfferCommands: () => ({ requestBankPaymentOffer: fake.request }),
  }),
);

import { fiatRatesAtom } from "@linky-fit/linky-core/state/shell/displayPrefs";
import {
  bankPaymentEditsAtom,
  bankPaymentPayloadAtom,
} from "@linky-fit/linky-core/state/wallet/bankPayment";
import {
  BankPaymentEditScreen,
  BankPaymentNewScreen,
  BankPaymentScreen,
} from "./BankPaymentScreens";

const SPD =
  "SPD*1.0*ACC:CZ6508000000192000145399*AM:250*CC:CZK*X-VS:42*MSG:Lunch";
const RATES = {
  brlPerBtc: 500_000,
  chfPerBtc: 80_000,
  czkPerBtc: 2_500_000,
  eurPerBtc: 100_000,
  fetchedAtMs: 1,
  usdPerBtc: 100_000,
};

const open = async (
  screen: "review" | "edit" | "new",
  payload: string | null = SPD,
) => {
  const registry = makeTestAppRegistry();
  registry.set(bankPaymentPayloadAtom, payload);
  registry.set(fiatRatesAtom, RATES);
  await render(
    screen === "review" ? (
      <BankPaymentScreen />
    ) : screen === "edit" ? (
      <BankPaymentEditScreen />
    ) : (
      <BankPaymentNewScreen />
    ),
    registry,
  );
  return registry;
};

const rows = () =>
  [
    ...document.querySelectorAll<HTMLElement>("[data-testid=bank-payment-row]"),
  ].map((row) => row.textContent);
const requestButton = () => byTestId(document.body, "bank-payment-request");

beforeEach(() => {
  fake.contacts = [
    { id: "contact-1", name: "Alice", npub: "npub1alice" },
    { id: "contact-2", name: "Bob", npub: "npub1bob" },
  ];
  fake.request.mockReset();
  fake.locksAcrossTabs = true;
  vi.mocked(Redirect).mockClear();
  vi.mocked(router.push).mockClear();
  vi.mocked(router.replace).mockClear();
});

describe("the bank payment screen", () => {
  it("returns to the wallet when opened without a bank QR, as after a reload", async () => {
    await open("review", null);
    expect(vi.mocked(Redirect).mock.calls[0]?.[0]).toEqual({ href: "/wallet" });
  });

  it.each([
    ["SPD", SPD, "19-2000145399/0800"],
    [
      "EPC",
      [
        "BCD",
        "002",
        "1",
        "SCT",
        "GIBAATWWXXX",
        "European Merchant",
        "AT611904300234573201",
        "EUR89.90",
        "",
        "",
        "",
        "Invoice 42",
      ].join("\n"),
      "AT611904300234573201",
    ],
    [
      "PAY by square",
      "0804E0001852MRIFJEG9EN3KEVS40HVB8ITUKPAFL63U4QVMOHJC10L52HC6FAMKFG2F0LLDBS4EBKNBL26QNS3HA5N0FUKL5D692PEU62IVVSB68000",
      "2918599669/1100",
    ],
    [
      "payme",
      "https://payme.sk/2/p/PME?IBAN=SK6807200002891987426353&AM=8.59&CC=EUR&MSG=Lunch&CN=Alice+Payee",
      "289-1987426353/0720",
    ],
    [
      "Pix",
      "00020101021126600014br.gov.bcb.pix0120alice@exemplo.com.br0214Almoco de hoje52040000530398654071234.565802BR5913Alice Pereira6009SAO PAULO62110507ALM2026630447DC",
      "alice@exemplo.com.br",
    ],
  ])(
    "shows the fields of a %s code and asks the first contacts",
    async (_format, payload, account) => {
      await open("review", payload);
      expect(rows().some((row) => row?.includes(account))).toBe(true);
      expect(requestButton()?.textContent).toBe("Ask 2 contacts to pay");
    },
  );

  it("asks the selected contacts once for a double tap and opens the offer once", async () => {
    let release = () => {};
    fake.request.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ chatId: "contact-1", offerId: "offer-1" });
        }),
    );
    await open("review");
    await press(
      document.querySelectorAll<HTMLElement>(
        "[data-testid=bank-payment-offer-contact]",
      )[1] ?? null,
    );
    expect(requestButton()?.textContent).toBe("Ask 1 contact to pay");
    await act(async () => {
      requestButton()?.click();
      requestButton()?.click();
    });
    await act(async () => release());
    await act(async () => requestButton()?.click());
    expect(fake.request).toHaveBeenCalledTimes(1);
    expect(fake.request.mock.calls[0]?.[0]).toMatchObject({
      amountSat: 10_000,
      contacts: [{ id: "contact-1" }],
      spdPayload: SPD,
    });
    expect(router.push).toHaveBeenCalledTimes(1);
    expect(vi.mocked(router.push).mock.calls[0]?.[0]).toMatch(
      /^\/chat\/[^/]+\/bank-payment-offer\/[^/]+$/,
    );
  });

  it("names a failed request", async () => {
    fake.request.mockResolvedValue(null);
    await open("review");
    await press(requestButton());
    expect(document.body.textContent).toContain(t("spdPaymentOfferFailed"));
  });

  it("asks for the single-tab risk first where tabs cannot lock each other out, and sends it along", async () => {
    fake.locksAcrossTabs = false;
    fake.request.mockResolvedValue(null);
    await open("review");
    expect(requestButton()).toBeNull();
    await press(buttonNamed(document.body, t("spdPaymentSingleTabContinue")));
    await press(requestButton());
    expect(fake.request.mock.calls[0]?.[0]).toMatchObject({
      singleTabRiskAccepted: true,
    });
  });

  it("asks for the amount a code leaves out instead of offering it", async () => {
    await open("review", "SPD*1.0*ACC:CZ6508000000192000145399*CC:CZK");
    expect(requestButton()).toBeNull();
    await press(buttonNamed(document.body, t("spdPaymentFillAmount")));
    expect(router.push).toHaveBeenCalledWith("/wallet/bank-payment/edit");
  });
});

describe("the bank payment fields", () => {
  it("keeps a confirmed edit for the review of the same code", async () => {
    const registry = await open("edit");
    await typeInto(
      byTestId<HTMLInputElement>(document.body, "bank-payment-field-AM"),
      "500",
    );
    await press(byTestId(document.body, "bank-payment-edit-confirm"));
    expect(registry.get(bankPaymentEditsAtom)).toMatchObject({
      confirmed: { AM: "500" },
      payload: SPD,
    });
    expect(router.back).toHaveBeenCalled();
  });

  it("names a field the payment cannot take and confirms nothing", async () => {
    await open("edit");
    await typeInto(
      byTestId<HTMLInputElement>(document.body, "bank-payment-field-ACC"),
      "123",
    );
    expect(document.body.textContent).toContain(t("spdPaymentInvalidAccount"));
    expect(
      byTestId(document.body, "bank-payment-edit-confirm")?.hasAttribute(
        "disabled",
      ),
    ).toBe(true);
  });

  it("takes the due date from a date picker that can clear it", async () => {
    const registry = await open("edit", `${SPD}*DT:20261205`);
    const due = () =>
      byTestId<HTMLInputElement>(document.body, "bank-payment-field-DT");
    expect(due()?.getAttribute("type")).toBe("date");
    expect(due()?.value).toBe("2026-12-05");
    await press(
      document.querySelector<HTMLElement>(
        `[aria-label="${t("spdPaymentDueDateClear")}"]`,
      ),
    );
    expect(due()?.value).toBe("");
    await typeInto(due(), "2027-01-31");
    await press(byTestId(document.body, "bank-payment-edit-confirm"));
    expect(registry.get(bankPaymentEditsAtom)).toMatchObject({
      confirmed: { DT: "20270131" },
    });
  });

  it("opens a payment typed in by hand for review", async () => {
    const registry = await open("new", null);
    await typeInto(
      byTestId<HTMLInputElement>(document.body, "bank-payment-field-ACC"),
      "19-2000145399/0800",
    );
    await typeInto(
      byTestId<HTMLInputElement>(document.body, "bank-payment-field-AM"),
      "120",
    );
    await press(byTestId(document.body, "bank-payment-edit-confirm"));
    const payload = registry.get(bankPaymentPayloadAtom) ?? "";
    expect(payload).toMatch(/^SPD\*1\.0\*/);
    expect(payload).toContain("ACC:CZ6508000000192000145399");
    expect(payload).toContain("AM:120");
    expect(router.replace).toHaveBeenCalledWith("/wallet/bank-payment");
  });
});
