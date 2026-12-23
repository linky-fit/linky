import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { contactRowsAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import { linkyStoreAtom } from "@linky-fit/linky-core/state/session/store";
import {
  displayPrefsAtom,
  fiatRatesAtom,
} from "@linky-fit/linky-core/state/shell/displayPrefs";
import { recurringPaymentOrdersAtom } from "@linky-fit/linky-core/state/wallet/recurring";
import { testPlatformPorts } from "@linky-fit/linky-core/testing/appRegistry";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import type { DisplayCurrency } from "@linky-fit/linky-core/utils/displayAmounts";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
import { makeRecurringPaymentsRepository } from "@linky-fit/linksync";
import {
  recurringProgressColumn,
  type RecurringAmount,
} from "@linky-fit/recurring-payment";
import {
  contactIdFor,
  recurringPaymentIdFor,
} from "@linky-fit/recurring-payment/testing";
import { Effect } from "effect";
import { AsyncResult, AtomRegistry } from "effect/reactivity";
import { act } from "react";
import { afterEach, expect, it } from "vitest";
import { byTestId, press, typeInto } from "../../../test/dom";
import { render, settle } from "../../../test/render";
import { testRoute } from "../../../test/route";
import { deviceSaltAtom } from "../../navigation/deviceSalt";
import { paramId } from "../../navigation/routes";
import { RecurringPaymentEditScreen } from "./RecurringPaymentScreens";

const ID = recurringPaymentIdFor("rp-1");
const CONTACT_ID = contactIdFor("contact-1");
const EUR: RecurringAmount = { amount: 1050, unit: "eur" };
const SAT: RecurringAmount = { amount: 25_000, unit: "sat" };
const RATES = {
  brlPerBtc: 450_000,
  chfPerBtc: 75_000,
  czkPerBtc: 2_000_000,
  eurPerBtc: 80_000,
  usdPerBtc: 90_000,
  fetchedAtMs: 1,
};

afterEach(() => {
  testRoute.params = {};
});

/** The edit screen of a payment fixed at `amount`, with the app showing `displayCurrency`. */
const openEdit = async (
  amount: RecurringAmount,
  displayCurrency: DisplayCurrency,
  {
    fiatRates = RATES,
    decimalAmountInputEnabled = true,
  }: {
    readonly fiatRates?: typeof RATES | null;
    readonly decimalAmountInputEnabled?: boolean;
  } = {},
) => {
  const { store } = makeTestLinkyStore();
  const firstDueAtSec = nowSeconds() + 86_400;
  await Effect.runPromise(
    makeRecurringPaymentsRepository(store).insert({
      id: ID,
      createdAtSec: nowSeconds(),
      contactId: CONTACT_ID,
      mintUrl: "https://mint.example",
      rail: "lightning",
      amount: amount.amount,
      unit: amount.unit,
      intervalUnit: "month",
      intervalCount: 1,
      anchorAtSec: firstDueAtSec,
      timeZone: "UTC",
      progress: recurringProgressColumn({
        runCount: 0,
        nextDueAtSec: firstDueAtSec,
      }),
    }),
  );
  const registry = AtomRegistry.make({
    initialValues: [
      [platformAtom, testPlatformPorts()],
      [linkyStoreAtom, AsyncResult.success(store)],
      [
        contactRowsAtom,
        [{ id: CONTACT_ID, name: "Carol", lnAddress: "carol@example.com" }],
      ],
      [fiatRatesAtom, fiatRates],
      [
        displayPrefsAtom,
        { lang: "en", displayCurrency, decimalAmountInputEnabled },
      ],
    ],
  });
  testRoute.params = {
    id: paramId("recurringPaymentEdit", "id", ID, registry.get(deviceSaltAtom)),
  };
  const screen = await render(<RecurringPaymentEditScreen />, registry);
  await settle();
  return {
    shownAmount: () => byTestId(screen, "amount-display")?.textContent,
    type: (key: string) =>
      act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key }));
      }),
    showIn: (displayCurrency: DisplayCurrency) =>
      act(async () =>
        registry.update(displayPrefsAtom, (prefs) => ({
          ...prefs,
          displayCurrency,
        })),
      ),
    setRates: (rates: typeof RATES) =>
      act(async () => registry.set(fiatRatesAtom, rates)),
    /** Saves with a changed note and returns the stored amount. */
    save: async () => {
      await typeInto(
        screen.querySelector(
          'input[data-testid="payment-note"], [data-testid="payment-note"] input',
        ),
        "rent",
      );
      await press(byTestId(screen, "recurring-save"));
      await settle();
      const order = registry.get(recurringPaymentOrdersAtom)?.[0];
      expect(order?.note).toBe("rent");
      return order?.amount;
    },
  };
};

it.each([
  [EUR, "sat", "13,125 satFixed at 10.5 EUR"],
  [EUR, "czk", "~263 CZKFixed at 10.5 EUR"],
  [EUR, "eur", "~10.5 EURFixed at 10.5 EUR"],
  [SAT, "eur", "~20 EURFixed at 25,000 sat"],
  [SAT, "sat", "25,000 sat"],
] as const)(
  "keeps an untouched %o while the app shows %s",
  async (amount, displayCurrency, shown) => {
    const edit = await openEdit(amount, displayCurrency);
    expect(edit.shownAmount()).toBe(shown);
    expect(await edit.save()).toEqual(amount);
  },
);

it("keeps an untouched fiat amount while there is no exchange rate", async () => {
  const edit = await openEdit(EUR, "sat", { fiatRates: null });
  expect(edit.shownAmount()).toContain("Fixed at 10.5 EUR");
  expect(await edit.save()).toEqual(EUR);
});

it("fixes a typed amount in the unit the app shows and names the old one", async () => {
  const edit = await openEdit(EUR, "sat");
  await edit.type("Backspace");
  expect(edit.shownAmount()).toBe("1,312 satWas fixed at 10.5 EUR");
  expect(await edit.save()).toEqual({ amount: 1312, unit: "sat" });
});

it("edits the exact fiat amount after switching to its currency", async () => {
  const edit = await openEdit(EUR, "sat");
  await edit.showIn("eur");
  await edit.type("5");
  expect(await edit.save()).toEqual({ amount: 1055, unit: "eur" });
});

it("edits the rounded fiat amount it shows while decimals are off", async () => {
  const edit = await openEdit({ amount: 1010, unit: "eur" }, "sat", {
    decimalAmountInputEnabled: false,
  });
  await edit.showIn("eur");
  expect(edit.shownAmount()).toBe("~10 EURFixed at 10.1 EUR");
  await edit.type("5");
  expect(edit.shownAmount()).toBe("~105 EURWas fixed at 10.1 EUR");
  expect(await edit.save()).toEqual({ amount: 10_500, unit: "eur" });
});

it("edits the converted amount it shows after the rate moved while decimals are off", async () => {
  const edit = await openEdit({ amount: 1000, unit: "eur" }, "sat", {
    decimalAmountInputEnabled: false,
  });
  await edit.setRates({ ...RATES, eurPerBtc: 72_000 });
  await edit.showIn("eur");
  expect(edit.shownAmount()).toBe("~9 EURFixed at 10 EUR");
  await edit.type("5");
  expect(await edit.save()).toEqual({ amount: 9500, unit: "eur" });
});

it("keeps the amount when the keypad rejects the pressed key", async () => {
  const edit = await openEdit(EUR, "btc");
  await edit.type("5");
  expect(edit.shownAmount()).toBe("0.00013125 ₿Fixed at 10.5 EUR");
  expect(await edit.save()).toEqual(EUR);
});

it("hides the fixed amount along with every other amount", async () => {
  const edit = await openEdit(EUR, "hidden");
  expect(edit.shownAmount()).toBe("*****");
  expect(await edit.save()).toEqual(EUR);
});
