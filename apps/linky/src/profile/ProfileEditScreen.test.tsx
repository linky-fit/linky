import { encodeNsec, NostrSecretKey } from "@linky-fit/linkstr";
import { installDistribution } from "@linky-fit/linky-core/platform/features";
import { ownedLightningAddressesAtom } from "@linky-fit/linky-core/state/contacts/profiles";
import {
  makeTestAppRegistry,
  signedInSession,
} from "@linky-fit/linky-core/testing/appRegistry";
import {
  invoiceTimestamp,
  makeLightningInvoice,
} from "@linky-fit/linky-core/testing/lightningInvoice";
import { createSecretKey } from "@linky-fit/linky-core/testing/nostrKeys";
import { walletOpsAtom } from "@linky-fit/linky-core/state/wallet/opQueue";
import { walletCommandsAtom } from "@linky-fit/linky-core/state/wallet/walletCommands";
import { walletBalancesOf } from "@linky-fit/linky-core/testing/walletFakes";
import { Exit } from "effect";
import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { byTestId, press, pressEnter, typeInto } from "../../test/dom";
import { render } from "../../test/render";
import { fakeWalletCommands } from "../../test/walletCommands";
import { ProfileEditScreen } from "./ProfileEditScreen";

vi.mock(
  "@linky-fit/linky-core/react/wallet/useWalletInventory",
  async (importOriginal) => {
    const original =
      await importOriginal<
        typeof import("@linky-fit/linky-core/react/wallet/useWalletInventory")
      >();
    return {
      ...original,
      useWalletBalance: () =>
        original.useWalletBalanceOf({
          ...original.useWalletInventory(),
          balances: walletBalancesOf({
            "https://one.example": 5_000,
            "https://two.example": 3_000,
          }),
        }),
    };
  },
);
const publishStatus = vi.hoisted(() => vi.fn());
vi.mock("@linky-fit/linkstr-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@linky-fit/linkstr-react")>()),
  useLinkstrCommands: () => ({
    publishProfile: async () => Exit.void,
    publishStatus,
  }),
}));
vi.mock("./useOwnProfileRead", () => ({
  useOwnProfileRead: () => ({ read: "read" }),
}));
vi.mock(
  "@linky-fit/linky-core/react/profile/useProxyPaymentCurrencies",
  () => ({
    useOwnProxyPaymentCurrencies: () => [],
  }),
);

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("allows existing addresses on the App Store without requesting a purchase invoice", async () => {
  installDistribution("appStore");
  vi.useFakeTimers();
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  const registry = makeTestAppRegistry({
    session: signedInSession({
      nsec: encodeNsec(NostrSecretKey.make(createSecretKey(11))),
    }),
  });
  registry.set(ownedLightningAddressesAtom, {
    addresses: ["alice@linky.fit"],
    loading: false,
  });
  const screen = await render(<ProfileEditScreen />, registry);
  const field = byTestId<HTMLInputElement>(screen, "profile-edit-ln-address");
  expect(byTestId(screen, "profile-own-ln-address")).toBeNull();
  await typeInto(field, "newname@linky.fit");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1500);
  });
  expect(fetcher).not.toHaveBeenCalled();
  expect(byTestId(screen, "profile-own-ln-address-purchase")).toBeNull();
  expect(screen.textContent).toContain("on this platform");
  expect(byTestId(screen, "profile-save")).toBeNull();

  await typeInto(field, "alice@example.org");
  expect(screen.textContent).not.toContain("on this platform");
  expect(byTestId(screen, "profile-save")).not.toBeNull();
  await press(screen.querySelector('[aria-label="Restore"]'));
  expect(field?.value).toBe("alice@linky.fit");
  expect(screen.textContent).not.toContain("on this platform");
  expect(byTestId(screen, "profile-save")).not.toBeNull();
});

it("sells an address for its price without asking which mint pays", async () => {
  installDistribution("web");
  vi.useFakeTimers({ now: invoiceTimestamp * 1000 });
  const invoice = makeLightningInvoice("21u");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === "PUT"
        ? Response.json(
            { data: { paymentToken: "token", paymentRequest: invoice } },
            { status: 402 },
          )
        : Response.json({ username: null }),
    ),
  );
  const registry = makeTestAppRegistry({
    session: signedInSession({
      nsec: encodeNsec(NostrSecretKey.make(createSecretKey(11))),
    }),
  });
  registry.set(ownedLightningAddressesAtom, { addresses: [], loading: false });
  const { commands, owner } = fakeWalletCommands();
  registry.set(walletCommandsAtom, owner);
  const screen = await render(<ProfileEditScreen />, registry);
  await typeInto(
    byTestId<HTMLInputElement>(screen, "profile-edit-ln-address"),
    "newname@linky.fit",
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1500);
  });
  const purchase = byTestId(screen, "profile-own-ln-address-purchase");
  await vi.waitFor(() => expect(purchase?.textContent).toMatch(/2,100 sat/));
  expect(byTestId(screen, "pay-mint-picker")).toBeNull();

  let received = () => {};
  await act(async () => {
    void registry
      .get(walletOpsAtom)
      .runQueuedTask(
        () => new Promise<void>((resolve) => (received = resolve)),
      );
  });
  await press(purchase);
  expect(screen.textContent).toContain("Your wallet is finishing");
  await act(async () => received());
  expect(commands.payLightningInvoiceWithCashu).not.toHaveBeenCalled();

  await press(purchase);
  await vi.waitFor(() =>
    expect(
      commands.payLightningInvoiceWithCashu,
    ).toHaveBeenCalledExactlyOnceWith(invoice),
  );
});

it("says what to do when the address check gets no usable answer", async () => {
  installDistribution("web");
  vi.useFakeTimers();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({}, { status: 500 })),
  );
  const registry = makeTestAppRegistry({
    session: signedInSession({
      nsec: encodeNsec(NostrSecretKey.make(createSecretKey(11))),
    }),
  });
  registry.set(ownedLightningAddressesAtom, { addresses: [], loading: false });
  const screen = await render(<ProfileEditScreen />, registry);
  await typeInto(
    byTestId<HTMLInputElement>(screen, "profile-edit-ln-address"),
    "newname@linky.fit",
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1500);
  });
  expect(screen.textContent).toContain("then enter the name again");
  expect(screen.textContent).not.toContain("HTTP 500");
});

it("saves on Enter only while the save button shows", async () => {
  installDistribution("web");
  publishStatus.mockResolvedValue(Exit.void);
  const registry = makeTestAppRegistry({
    session: signedInSession({
      nsec: encodeNsec(NostrSecretKey.make(createSecretKey(11))),
    }),
  });
  registry.set(ownedLightningAddressesAtom, { addresses: [], loading: false });
  const screen = await render(<ProfileEditScreen />, registry);
  const name = byTestId<HTMLInputElement>(screen, "profile-edit-name");

  await pressEnter(name);
  expect(publishStatus).not.toHaveBeenCalled();

  await typeInto(name, "Alice");
  await pressEnter(name);
  expect(publishStatus).toHaveBeenCalledOnce();
});
