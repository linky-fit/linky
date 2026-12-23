import {
  contactPayMethodAtom,
  lnAddressPayTargetAtom,
} from "@linky-fit/linky-core/state/wallet/contactPay";
import { walletCommandsAtom } from "@linky-fit/linky-core/state/wallet/walletCommands";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { walletBalancesOf } from "@linky-fit/linky-core/testing/walletFakes";
import { createIdFromString } from "@linky-fit/linksync";
import { Atom } from "effect/reactivity";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { buttonNamed, byTestId, press } from "../../test/dom";
import { render, settle } from "../../test/render";
import { testRoute } from "../../test/route";
import { fakeWalletCommands } from "../../test/walletCommands";
import { deviceSaltAtom } from "../navigation/deviceSalt";
import { paramId } from "../navigation/routes";
import { ContactPayScreen } from "./ContactPayScreen";
import { LnAddressPayScreen } from "./LnAddressPayScreen";

const contact = {
  id: createIdFromString<"Contact">("alice"),
  name: "Alice",
  lnAddress: "alice@example.com",
};
vi.mock(
  "@linky-fit/linky-core/state/contacts/readModel",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@linky-fit/linky-core/state/contacts/readModel")
    >()),
    contactsAtom: Atom.make(() => [contact]),
    contactsLoadedAtom: Atom.make(true),
  }),
);
vi.mock(
  "@linky-fit/linky-core/react/wallet/useWalletInventory",
  async (importOriginal) => {
    const original =
      await importOriginal<
        typeof import("@linky-fit/linky-core/react/wallet/useWalletInventory")
      >();
    return {
      ...original,
      useWalletInventory: () => ({
        ...original.useWalletInventory(),
        balances: walletBalancesOf({ "https://one.example": 11 }),
        loaded: true,
      }),
    };
  },
);

const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset().mockImplementation(async () =>
    Response.json({
      callback: "https://example.com/callback",
      maxSendable: 100_000,
      metadata: '[["text/plain","payment"]]',
      minSendable: 1_000,
      tag: "payRequest",
    }),
  );
});
afterEach(() => {
  testRoute.params = {};
  vi.unstubAllGlobals();
});

const walletRegistry = () => {
  const registry = makeTestAppRegistry();
  registry.set(walletCommandsAtom, fakeWalletCommands().owner);
  return registry;
};
const canPay = (screen: HTMLElement) => {
  const button = byTestId(screen, "pay-send");
  if (!button) throw new Error("no pay button");
  return (
    !button.hasAttribute("disabled") &&
    button.getAttribute("aria-disabled") !== "true"
  );
};

it("opens the second pay screen ready, without looking the address up again", async () => {
  const registry = walletRegistry();
  registry.set(contactPayMethodAtom, "lightning");
  testRoute.params = {
    id: paramId("contactPay", "id", contact.id, registry.get(deviceSaltAtom)),
  };
  const contactPay = await render(<ContactPayScreen />, registry);
  await settle();
  await press(buttonNamed(contactPay, "1"));
  // From here on a lookup would never be answered.
  fetchMock.mockImplementation(() => new Promise(() => {}));
  await press(byTestId(contactPay, "pay-send"));

  expect(registry.get(lnAddressPayTargetAtom)).toBe(contact.lnAddress);
  const addressPay = await render(<LnAddressPayScreen />, registry);
  expect(canPay(addressPay)).toBe(true);
  expect(fetchMock).toHaveBeenCalledOnce();
});

it("lets people load the payment details again after a failure", async () => {
  fetchMock.mockImplementationOnce(async () =>
    Response.json({ status: "ERROR", reason: "Service is busy" }),
  );
  const registry = walletRegistry();
  registry.set(lnAddressPayTargetAtom, "bob@example.com");
  const screen = await render(<LnAddressPayScreen />, registry);
  await settle();
  await press(buttonNamed(screen, "1"));
  expect(screen.textContent).toContain(
    "Linky couldn't load this code or address",
  );
  expect(canPay(screen)).toBe(false);

  await press(buttonNamed(screen, "Try again"));
  await settle();
  expect(screen.textContent).not.toContain(
    "Linky couldn't load this code or address",
  );
  expect(canPay(screen)).toBe(true);
});
