import { createIdFromString } from "@linky-fit/linksync";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import {
  contactPaymentIntentAtom,
  payAmountAtom,
} from "@linky-fit/linky-core/state/wallet/contactPay";
import { router } from "expo-router";
import { act } from "react";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { byTestId } from "../../test/dom";
import { render } from "../../test/render";
import { testRoute } from "../../test/route";
import { deviceSaltAtom } from "../navigation/deviceSalt";
import { paramId } from "../navigation/routes";

const BOB = createIdFromString<"Contact">("bob");
interface TestContact {
  id: string;
  name: string;
  npub: string | null;
  lnAddress: string | null;
}
const fake: {
  pay: Mock<() => Promise<void>>;
  contacts: TestContact[];
} = vi.hoisted(() => ({
  pay: vi.fn(async () => {}),
  contacts: [],
}));
vi.mock("@linky-fit/linky-core/react/wallet/useContactPayments", () => ({
  useContactPayments: () => ({ paySelectedContact: fake.pay }),
}));
vi.mock(
  "@linky-fit/linky-core/state/contacts/readModel",
  async (importOriginal) => {
    const { Atom } = await import("effect/reactivity");
    return {
      ...(await importOriginal<
        typeof import("@linky-fit/linky-core/state/contacts/readModel")
      >()),
      contactsAtom: Atom.readable(() => fake.contacts),
      contactsLoadedAtom: Atom.make(true),
    };
  },
);
const requests: {
  params:
    | Parameters<
        typeof import("@linky-fit/linky-core/react/wallet/useContactPaymentRequest").useContactPaymentRequest
      >[0]
    | null;
  request: Mock<(options: { note: string | null }) => Promise<void>>;
} = vi.hoisted(() => ({ params: null, request: vi.fn(async () => {}) }));
vi.mock("@linky-fit/linky-core/react/wallet/useContactPaymentRequest", () => ({
  useContactPaymentRequest: (params: NonNullable<typeof requests.params>) => {
    requests.params = params;
    return requests.request;
  },
}));
vi.mock("@linky-fit/linky-core/state/messages/chatWrites", async () => {
  const { Atom, AsyncResult } = await import("effect/reactivity");
  return {
    chatWritesAtom: Atom.make(
      AsyncResult.success({
        appendLocalNostrMessage: () => ({ id: "", written: Promise.resolve() }),
        updateLocalNostrMessage: () => Promise.resolve({ ok: true }),
      }),
    ),
  };
});
vi.mock("@linky-fit/linky-core/react/wallet/useWalletStorage", () => ({
  usePaymentLog: () => ({ logPaymentEvent: () => {} }),
}));
vi.mock("./useBalance", () => ({
  useLoadedBalance: () => ({ cashuBalance: 500, cashuBalanceAfterMelt: 900 }),
}));

import { ContactPayScreen } from "./ContactPayScreen";

const openPay = async (intent: "pay" | "request" = "pay") => {
  const registry = makeTestAppRegistry();
  registry.set(contactPaymentIntentAtom, intent);
  testRoute.params = {
    id: paramId("contactPay", "id", BOB, registry.get(deviceSaltAtom)),
  };
  await render(<ContactPayScreen />, registry);
  return registry;
};

describe("ContactPayScreen", () => {
  beforeEach(() => {
    fake.contacts = [
      {
        id: BOB,
        name: "Bob",
        npub: "npub1sg6plzptd64u62a878hep2kev88swjh3tw00gjsfl8f237lmu63q0uf63m",
        lnAddress: "bob@pay.test",
      },
    ];
  });

  it("asks the contact for the typed amount with the note, once for a double tap, and goes back to where it was opened", async () => {
    const registry = await openPay("request");
    await act(async () => registry.set(payAmountAtom, "2100"));
    expect(byTestId(document.body, "pay-send")?.textContent).toContain(
      "Request",
    );
    expect(requests.params?.contactId).toBe(BOB);
    expect(requests.params?.selectedContact?.id).toBe(BOB);

    let release = () => {};
    requests.request.mockImplementationOnce(
      () => new Promise<void>((resolve) => (release = resolve)),
    );
    const send = byTestId(document.body, "pay-send");
    await act(async () => {
      send?.click();
      send?.click();
    });
    await act(async () => release());
    expect(requests.request).toHaveBeenCalledExactlyOnceWith({ note: null });

    act(() => requests.params?.leaveTo("chat", BOB));
    expect(router.replace).toHaveBeenCalled();
  });
});
