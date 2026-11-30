import { createIdFromString } from "@linky-fit/linksync";
import type { UseContactPaymentsParams } from "@linky-fit/linky-core/react/wallet/useContactPayments";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import {
  contactPaymentIntentAtom,
  lnAddressPayTargetAtom,
  payAmountAtom,
} from "@linky-fit/linky-core/state/wallet/contactPay";
import { MintUrl } from "@linky-fit/linkshu";
import { router } from "expo-router";
import { act } from "react";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { byTestId, press } from "../../test/dom";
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
  params: UseContactPaymentsParams | null;
  pay: Mock<() => Promise<void>>;
  offerMove: Mock<() => void>;
  contacts: TestContact[];
} = vi.hoisted(() => ({
  params: null,
  pay: vi.fn(async () => {}),
  offerMove: vi.fn(),
  contacts: [],
}));
vi.mock("@linky-fit/linky-core/react/wallet/useContactPayments", () => ({
  useContactPayments: (params: UseContactPaymentsParams) => {
    fake.params = params;
    return { paySelectedContact: fake.pay };
  },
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
vi.mock("./useMintMoveOffer", () => ({
  useMintMoveOffer: () => fake.offerMove,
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
    fake.params = null;
    fake.offerMove.mockClear();
    vi.mocked(router.push).mockClear();
    fake.contacts = [
      {
        id: BOB,
        name: "Bob",
        npub: "npub1sg6plzptd64u62a878hep2kev88swjh3tw00gjsfl8f237lmu63q0uf63m",
        lnAddress: "bob@pay.test",
      },
    ];
  });

  it("pays the contact the path names, on this screen's route", async () => {
    await openPay();
    expect(document.body.textContent).toContain("Bob");
    expect(fake.params?.selectedContact?.id).toBe(BOB);
    expect(fake.params?.routeKind).toBe("contactPay");
  });

  it("offers the move into the default mint for a payment only a move covers", async () => {
    await openPay();
    const shortfall = {
      _tag: "NeedsMintMove",
      fromMint: MintUrl.make("https://other.example"),
      toMint: MintUrl.make("https://cashu.cz"),
      amountSat: 100,
    } as const;
    act(() => fake.params?.reportShortfall(shortfall));
    expect(fake.offerMove).toHaveBeenCalledWith(shortfall);
  });

  it("opens the lightning address payment with the address in its atom, not the path", async () => {
    const registry = await openPay();
    act(() => fake.params?.openLnAddressPay("bob@pay.test"));
    expect(registry.get(lnAddressPayTargetAtom)).toBe("bob@pay.test");
    expect(router.push).toHaveBeenCalledWith("/payln");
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

  it("sends nothing more for a tap that lands after the request went out, while the screen leaves", async () => {
    const registry = await openPay("request");
    await act(async () => registry.set(payAmountAtom, "2100"));
    requests.request.mockClear();
    requests.request.mockImplementationOnce(async () =>
      requests.params?.leaveTo("chat", BOB),
    );
    await press(byTestId(document.body, "pay-send"));
    await press(byTestId(document.body, "pay-send"));
    expect(requests.request).toHaveBeenCalledOnce();
  });
});
