import {
  dateTimeLocalToEpoch,
  epochToDateTimeLocal,
} from "@linky-fit/linky-core/lib/recurringPaymentDisplay";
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
import { recurringPaymentUpdate } from "@linky-fit/linky-core/lib/recurringPaymentStore";
import { makeRecurringPaymentsRepository } from "@linky-fit/linksync";
import {
  recurringProgressColumn,
  runPaidPatch,
  type RecurringAmount,
  type RecurringInterval,
  type RecurringScheduleState,
} from "@linky-fit/recurring-payment";
import {
  contactIdFor,
  recurringPaymentIdFor,
} from "@linky-fit/recurring-payment/testing";
import { Effect } from "effect";
import { AsyncResult, AtomRegistry } from "effect/reactivity";
import { act, type ComponentType } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { byTestId, press, typeInto } from "../../../test/dom";
import { render, settle } from "../../../test/render";
import { testRoute } from "../../../test/route";
import { deviceSaltAtom } from "../../navigation/deviceSalt";
import { paramId } from "../../navigation/routes";
import {
  RecurringPaymentEditScreen,
  RecurringPaymentScreen,
} from "./RecurringPaymentScreens";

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
  vi.useRealTimers();
  testRoute.params = {};
});

const epoch = (iso: string) => Date.parse(iso) / 1000;

/** A payment on the last day of each month, started in January and next due in February. */
const MONTH_END: RecurringScheduleState = {
  anchorAtSec: epoch("2027-01-31T17:00:00Z"),
  interval: { unit: "month", count: 1 },
  timeZone: "America/New_York",
  nextDueAtSec: epoch("2027-02-28T17:00:00Z"),
  runCount: 1,
  pausedAtSec: null,
};

/** The edit screen of a payment fixed at `amount`, with the app showing `displayCurrency`. */
const openEdit = async (
  amount: RecurringAmount,
  displayCurrency: DisplayCurrency,
  {
    fiatRates = RATES,
    decimalAmountInputEnabled = true,
    schedule,
    screen: Screen = RecurringPaymentEditScreen,
  }: {
    readonly fiatRates?: typeof RATES | null;
    readonly decimalAmountInputEnabled?: boolean;
    readonly schedule?: RecurringScheduleState;
    readonly screen?: ComponentType;
  } = {},
) => {
  const { store } = makeTestLinkyStore();
  const repository = makeRecurringPaymentsRepository(store);
  const firstDueAtSec = nowSeconds() + 86_400;
  const {
    anchorAtSec,
    interval,
    timeZone,
    nextDueAtSec,
    runCount,
    pausedAtSec,
  } = schedule ?? {
    anchorAtSec: firstDueAtSec,
    interval: { unit: "month", count: 1 },
    timeZone: "UTC",
    nextDueAtSec: firstDueAtSec,
    runCount: 0,
    pausedAtSec: null,
  };
  await Effect.runPromise(
    repository.insert({
      id: ID,
      createdAtSec: nowSeconds(),
      contactId: CONTACT_ID,
      mintUrl: "https://mint.example",
      rail: "lightning",
      amount: amount.amount,
      unit: amount.unit,
      intervalUnit: interval.unit,
      intervalCount: interval.count,
      anchorAtSec,
      timeZone,
      progress: recurringProgressColumn({ runCount, nextDueAtSec }),
      ...(pausedAtSec === null ? {} : { pausedAtSec }),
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
  const screen = await render(<Screen />, registry);
  await settle();
  const order = () => registry.get(recurringPaymentOrdersAtom)?.[0];
  return {
    screen,
    order,
    /** Marks the due run paid, as the scheduler does while the form is open. */
    payDueRun: () =>
      act(async () => {
        const due = order();
        if (!due) throw new Error("no recurring payment");
        const { nextDueAtSec, runCount } = due.schedule;
        const patch = runPaidPatch(
          {
            order: due,
            dueAtSec: nextDueAtSec,
            runIndex: runCount,
          },
          nowSeconds(),
        );
        await Effect.runPromise(
          repository.update(ID, recurringPaymentUpdate(patch)),
        );
      }),
    /** Another device changes how often the payment repeats. */
    syncInterval: (interval: RecurringInterval) =>
      act(async () => {
        await Effect.runPromise(
          repository.update(ID, {
            intervalUnit: interval.unit,
            intervalCount: interval.count,
          }),
        );
      }),
    pickFrequency: (name: string) =>
      press(
        [...screen.querySelectorAll<HTMLElement>('[role="radio"]')].find(
          (radio) => radio.textContent === name,
        ) ?? null,
      ),
    pickNextRun: (value: string) =>
      typeInto(screen.querySelector('input[type="datetime-local"]'), value),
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
      expect(order()?.note).toBe("rent");
      return order()?.amount;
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

describe("the schedule", () => {
  // New York moved to daylight saving time since the February run.
  const marchRunSec = epoch("2027-03-31T16:00:00Z");
  const marchHint = `Next payment ${new Date(marchRunSec * 1000).toLocaleDateString("en-US", { year: "numeric", month: "2-digit", day: "2-digit" })}`;

  const openMonthEnd = (
    nowIso = "2027-02-10T12:00:00Z",
    schedule = MONTH_END,
  ) => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(nowIso) });
    return openEdit(SAT, "sat", { schedule });
  };

  it("stays on the last day of each month when only the note changes", async () => {
    const edit = await openMonthEnd();
    expect(edit.screen.textContent).toContain(marchHint);
    await edit.save();
    expect(edit.order()?.schedule).toEqual(MONTH_END);
  });

  it("stays when another frequency and time are picked and put back", async () => {
    const edit = await openMonthEnd();
    await edit.pickFrequency("Weekly");
    await edit.pickFrequency("Monthly");
    await edit.pickNextRun("2027-03-05T10:00");
    await edit.pickNextRun(epochToDateTimeLocal(MONTH_END.nextDueAtSec));
    await edit.save();
    expect(edit.order()?.schedule).toEqual(MONTH_END);
  });

  it.each([
    ["overdue", null],
    ["paused overdue", epoch("2027-02-20T12:00:00Z")],
  ])(
    "stays when the note of an %s payment changes",
    async (_state, pausedAtSec) => {
      const schedule = { ...MONTH_END, pausedAtSec };
      const edit = await openMonthEnd("2027-03-02T12:00:00Z", schedule);
      expect(edit.screen.textContent).toContain(marchHint);
      await edit.save();
      expect(edit.order()?.schedule).toEqual(schedule);
    },
  );

  it("keeps a frequency another device picked while the form was open", async () => {
    const edit = await openMonthEnd();
    const interval: RecurringInterval = { unit: "week", count: 1 };
    await edit.syncInterval(interval);
    await edit.save();
    expect(edit.order()?.schedule).toEqual({ ...MONTH_END, interval });
  });

  it("keeps a run that went out while the form was open", async () => {
    const edit = await openMonthEnd("2027-02-28T17:00:00Z");
    await edit.payDueRun();
    await edit.save();
    expect(edit.order()?.schedule).toEqual({
      ...MONTH_END,
      runCount: 2,
      nextDueAtSec: marchRunSec,
    });
  });

  it("restarts from the next payment on a newly picked frequency", async () => {
    const edit = await openMonthEnd();
    await edit.pickFrequency("Weekly");
    await edit.save();
    expect(edit.order()?.schedule).toMatchObject({
      anchorAtSec: MONTH_END.nextDueAtSec,
      interval: { unit: "week", count: 1 },
      nextDueAtSec: MONTH_END.nextDueAtSec,
      runCount: 1,
    });
  });

  it("restarts from a newly picked time", async () => {
    const edit = await openMonthEnd();
    await edit.pickNextRun("2027-03-05T10:00");
    await edit.save();
    const picked = dateTimeLocalToEpoch("2027-03-05T10:00");
    expect(edit.order()?.schedule).toMatchObject({
      anchorAtSec: picked,
      interval: MONTH_END.interval,
      nextDueAtSec: picked,
      runCount: 1,
    });
  });
});

it.each([
  [EUR, "sat", "~13,125 satFixed at 10.5 EUR"],
  [EUR, "eur", "10.5 EUR"],
  [SAT, "eur", "~20 EURFixed at 25,000 sat"],
  [SAT, "btc", "0.00025 ₿"],
  [EUR, "hidden", "*****"],
] as const)(
  "shows on its page what %o is fixed at while the app shows %s",
  async (amount, displayCurrency, shown) => {
    const { screen } = await openEdit(amount, displayCurrency, {
      screen: RecurringPaymentScreen,
    });
    expect(byTestId(screen, "recurring-detail-amount")?.textContent).toBe(
      shown,
    );
  },
);
