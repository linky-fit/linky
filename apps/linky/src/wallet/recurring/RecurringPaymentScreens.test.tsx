import { epochToDateTimeLocal } from "@linky-fit/linky-core/lib/recurringPaymentDisplay";
import type { ContactSummary } from "@linky-fit/linky-core/react/contacts/useContactSummaries";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import {
  contactIdFor,
  recurringOrderFixture,
} from "@linky-fit/linky-core/testing/recurringOrders";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
import type { RecurringPaymentOrder } from "@linky-fit/recurring-payment";
import { router } from "expo-router";
import { act } from "react";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { buttonNamed, byTestId, press, typeInto } from "../../../test/dom";
import { render } from "../../../test/render";
import { testRoute } from "../../../test/route";
import { deviceSaltAtom } from "../../navigation/deviceSalt";
import { paramId } from "../../navigation/routes";

const ALICE = contactIdFor("alice");
const LINKY = contactIdFor("linky");

const fake: {
  contacts: Map<string, ContactSummary>;
  orders: RecurringPaymentOrder[];
  linkySaved: boolean;
  ensureLinky: Mock<() => string | null>;
  create: Mock<(input: { amount: unknown }) => Promise<boolean>>;
  update: Mock<() => Promise<boolean>>;
  pause: Mock<(order: RecurringPaymentOrder, paused: boolean) => Promise<void>>;
  requestDelete: Mock<(order: RecurringPaymentOrder) => Promise<boolean>>;
  armedDeleteId: string | null;
} = vi.hoisted(() => ({
  contacts: new Map(),
  orders: [],
  linkySaved: false,
  ensureLinky: vi.fn(() => null),
  create: vi.fn(async () => true),
  update: vi.fn(async () => true),
  pause: vi.fn(async () => {}),
  requestDelete: vi.fn(async () => true),
  armedDeleteId: null,
}));

vi.mock(
  "@linky-fit/linky-core/react/wallet/useRecurringPaymentsActions",
  () => ({
    useRecurringMintUrl: () => "https://mint.example",
    useRecurringPaymentsActions: () => ({
      createRecurringPayment: fake.create,
      updateRecurringPayment: fake.update,
      setRecurringPaymentPaused: fake.pause,
      requestDeleteRecurringPayment: fake.requestDelete,
      pendingRecurringPaymentDeleteId: fake.armedDeleteId,
    }),
  }),
);
vi.mock(
  "@linky-fit/linky-core/react/contacts/useContactSummaries",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@linky-fit/linky-core/react/contacts/useContactSummaries")
    >()),
    useContactSummaries: () => fake.contacts,
  }),
);
vi.mock("@linky-fit/linky-core/react/contacts/useLinkyContact", () => ({
  useLinkyContact: () => ({
    contact: {
      deleted: false,
      id: fake.linkySaved ? LINKY : "",
      lnAddress: null,
      name: "Linky",
      npub: "npub1linky",
    },
    ensure: fake.ensureLinky,
    saved: fake.linkySaved,
  }),
}));
vi.mock(
  "@linky-fit/linky-core/state/wallet/recurring",
  async (importOriginal) => {
    const { Atom } = await import("effect/reactivity");
    return {
      ...(await importOriginal<
        typeof import("@linky-fit/linky-core/state/wallet/recurring")
      >()),
      recurringPaymentOrdersAtom: Atom.readable(() => fake.orders),
    };
  },
);

import { recurringPaymentPrefillAtom } from "@linky-fit/linky-core/state/wallet/recurring";
import {
  RecurringPaymentNewScreen,
  RecurringPaymentScreen,
} from "./RecurringPaymentScreens";

const alice: ContactSummary = {
  deleted: false,
  id: ALICE,
  lnAddress: null,
  name: "Alice",
  npub: "npub1alice",
};

const openNew = async (prefill?: {
  amountSat: number | null;
  contactId: string;
}) => {
  const registry = makeTestAppRegistry();
  if (prefill) registry.set(recurringPaymentPrefillAtom, prefill);
  testRoute.params = {};
  await render(<RecurringPaymentNewScreen />, registry);
  return registry;
};

const openDetail = async (order: RecurringPaymentOrder) => {
  const registry = makeTestAppRegistry();
  testRoute.params = {
    id: paramId(
      "recurringPayment",
      "id",
      order.id,
      registry.get(deviceSaltAtom),
    ),
  };
  await render(<RecurringPaymentScreen />, registry);
};

const saveButton = () => byTestId(document.body, "recurring-save");

beforeEach(() => {
  fake.contacts = new Map([[ALICE, alice]]);
  fake.orders = [];
  fake.linkySaved = false;
  fake.armedDeleteId = null;
  for (const mock of [
    fake.ensureLinky,
    fake.create,
    fake.update,
    fake.pause,
    fake.requestDelete,
  ])
    mock.mockClear();
  vi.mocked(router.replace).mockClear();
});

describe("the new recurring payment form", () => {
  it("offers the Linky team first, ahead of the contacts, and saves it as a contact when picked the first time", async () => {
    fake.ensureLinky.mockReturnValue(LINKY);
    await openNew();
    const rows = [
      ...document.querySelectorAll<HTMLElement>(
        "[data-testid=recurring-picker-linky], [data-testid=recurring-picker-contact]",
      ),
    ].map((row) => row.dataset.testid);
    expect(rows).toEqual([
      "recurring-picker-linky",
      "recurring-picker-contact",
    ]);

    await press(byTestId(document.body, "recurring-picker-linky"));
    expect(fake.ensureLinky).toHaveBeenCalledOnce();
  });

  it("saves nothing without an amount or with a first payment in the past", async () => {
    await openNew({ amountSat: 0, contactId: ALICE });
    expect(saveButton()?.hasAttribute("disabled")).toBe(true);
    await press(buttonNamed(document.body, "1"));
    await press(buttonNamed(document.body, "0"));
    expect(saveButton()?.hasAttribute("disabled")).toBe(false);

    await typeInto(
      byTestId<HTMLInputElement>(document.body, "recurring-first-run"),
      epochToDateTimeLocal(nowSeconds() - 120),
    );
    expect(saveButton()?.hasAttribute("disabled")).toBe(true);
  });

  it("prefills only the contact of an old link that named no amount", async () => {
    await openNew({ amountSat: null, contactId: ALICE });
    expect(
      byTestId(document.body, "recurring-recipient-name")?.textContent,
    ).toBe("Alice");
    expect(saveButton()?.hasAttribute("disabled")).toBe(true);
  });

  it("prefills the contact and amount of a payment being repeated, and saves it once for a double tap", async () => {
    let release = () => {};
    fake.create.mockImplementationOnce(
      () => new Promise<boolean>((resolve) => (release = () => resolve(true))),
    );
    const registry = await openNew({ amountSat: 10, contactId: ALICE });
    expect(
      byTestId(document.body, "recurring-recipient-name")?.textContent,
    ).toBe("Alice");
    expect(registry.get(recurringPaymentPrefillAtom)).toBeNull();

    await act(async () => {
      saveButton()?.click();
      saveButton()?.click();
    });
    await act(async () => release());
    expect(fake.create).toHaveBeenCalledOnce();
    expect(fake.create.mock.calls[0]?.[0]).toMatchObject({
      amount: { amount: 10 },
      contactId: ALICE,
      interval: { unit: "month", count: 1 },
    });
    expect(router.replace).toHaveBeenCalled();
  });

  it("saves nothing more for a tap that lands after the save went through, while the screen leaves", async () => {
    await openNew({ amountSat: 10, contactId: ALICE });
    await press(saveButton());
    await press(saveButton());
    expect(fake.create).toHaveBeenCalledOnce();
  });
});

describe("a recurring payment's screen", () => {
  const order = recurringOrderFixture({ contactId: ALICE });

  it("shows whom it pays and its runs, and pauses it", async () => {
    fake.orders = [order];
    await openDetail(order);
    expect(document.body.textContent).toContain("Alice");
    expect(
      byTestId(document.body, "recurring-runs-count")?.textContent,
    ).toContain(String(order.schedule.runCount));
    await press(byTestId(document.body, "recurring-pause"));
    expect(fake.pause).toHaveBeenCalledWith(order, true);
  });

  it("returns to the history once deleting it went through", async () => {
    fake.orders = [order];
    await openDetail(order);
    await press(byTestId(document.body, "recurring-delete"));
    expect(fake.requestDelete).toHaveBeenCalledWith(order);
    expect(router.replace).toHaveBeenCalled();
  });
});
