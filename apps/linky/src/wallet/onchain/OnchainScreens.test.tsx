import type { OnchainTransferId } from "@linky-fit/linksync";
import { en } from "@linky-fit/linky-core/i18n/en";
import type {
  NewOnchainTransferDraft,
  OnchainTransferView,
} from "@linky-fit/linky-core/lib/onchainTransfers";
import type { OnchainConfigState } from "@linky-fit/linky-core/state/wallet/onchainConfig";
import {
  onchainTransfersAtom,
  paidOnchainSendIdsAtom,
} from "@linky-fit/linky-core/state/wallet/onchainTransfers";
import {
  makeTestAppRegistry,
  testPlatformPorts,
} from "@linky-fit/linky-core/testing/appRegistry";
import {
  MAINNET_ADDRESS,
  onchainConfigFixture,
  onchainTransferViewFixture,
  REGTEST_ADDRESS,
} from "@linky-fit/linky-core/testing/onchainTransfers";
import { type OnchainConfig } from "@linky-fit/onchain-transfer";
import { router } from "expo-router";
import { act } from "react";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { byTestId, press, typeInto } from "../../../test/dom";
import { render } from "../../../test/render";
import { testRoute } from "../../../test/route";
import { deviceSaltAtom } from "../../navigation/deviceSalt";
import { paramId } from "../../navigation/routes";

const fake: {
  config: OnchainConfigState;
  loaded: boolean;
  payableSat: number;
  walletBusy: boolean;
  records: ReadonlyArray<{ id: string }> | null;
  requestOnchainTransfer: Mock<
    (draft: NewOnchainTransferDraft, config: OnchainConfig) => Promise<boolean>
  >;
  cancelOnchainTransfer: Mock<(transfer: OnchainTransferView) => Promise<void>>;
  sendOnchainTransferPayment: Mock<
    (transfer: OnchainTransferView, config: OnchainConfig) => void
  >;
  contactSupport: Mock<(id: OnchainTransferId | null) => void>;
  checkPayout: Mock<(address: string, explorerUrl: string) => void>;
} = vi.hoisted(() => ({
  config: { status: "loading" },
  loaded: true,
  payableSat: 1_000_000,
  walletBusy: false,
  records: null,
  requestOnchainTransfer: vi.fn(),
  cancelOnchainTransfer: vi.fn(),
  sendOnchainTransferPayment: vi.fn(),
  contactSupport: vi.fn(),
  checkPayout: vi.fn(),
}));

vi.mock(
  "@linky-fit/linky-core/react/wallet/useOnchainTransferCommands",
  () => ({
    useOnchainConfig: () => fake.config,
    useOnchainTransfersSync: () => {},
    useOnchainTransferCommands: () => ({
      cancelOnchainTransfer: fake.cancelOnchainTransfer,
      contactSupport: fake.contactSupport,
      requestOnchainTransfer: fake.requestOnchainTransfer,
      sendOnchainTransferPayment: fake.sendOnchainTransferPayment,
    }),
  }),
);
vi.mock("@linky-fit/linky-core/react/wallet/useOnchainPayoutCheck", () => ({
  useOnchainPayoutCheck: () => fake.checkPayout,
}));
vi.mock(
  "@linky-fit/linky-core/react/wallet/useWalletInventory",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@linky-fit/linky-core/react/wallet/useWalletInventory")
    >()),
    useWalletInventory: () => ({ loaded: fake.loaded }),
    useWalletBalance: () => ({
      cashuBalanceAfterMelt: fake.payableSat,
      cashuIsBusy: fake.walletBusy,
    }),
  }),
);
vi.mock("@linky-fit/linky-core/react/useLinksync", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@linky-fit/linky-core/react/useLinksync")
  >()),
  useOnchainTransfersRepository: () => ({}),
}));
vi.mock("@linky-fit/linksync/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@linky-fit/linksync/react")>()),
  useLiveValue: () => fake.records,
}));

import { OnchainReceiveScreen } from "./OnchainReceiveScreen";
import { OnchainSendForm } from "./OnchainSendScreen";
import { OnchainTransferScreen } from "./OnchainTransferScreen";

const ready = (
  overrides: Parameters<typeof onchainConfigFixture>[0] = {},
): OnchainConfigState => ({
  status: "ready",
  config: onchainConfigFixture(overrides),
});

/** A registry whose build knows an operator and whose transfers the sync derived. */
const registryWith = (transfers: readonly OnchainTransferView[] = []) => {
  const base = testPlatformPorts();
  const registry = makeTestAppRegistry({
    ports: testPlatformPorts({
      config: { ...base.config, appVersion: "26.11.0" },
    }),
  });
  registry.set(onchainTransfersAtom, transfers);
  return registry;
};

const disabled = (element: HTMLElement | null) =>
  element?.getAttribute("aria-disabled") === "true" ||
  element?.hasAttribute("disabled") === true;

const transferPath = (
  registry: ReturnType<typeof registryWith>,
  id: OnchainTransferId,
) =>
  `/wallet/onchain/${paramId("onchainTransfer", "id", id, registry.get(deviceSaltAtom))}`;

beforeEach(() => {
  fake.config = ready();
  fake.loaded = true;
  fake.payableSat = 1_000_000;
  fake.walletBusy = false;
  fake.records = null;
  for (const mock of [
    fake.requestOnchainTransfer,
    fake.cancelOnchainTransfer,
    fake.sendOnchainTransferPayment,
    fake.contactSupport,
    fake.checkPayout,
  ])
    mock.mockReset();
  fake.requestOnchainTransfer.mockResolvedValue(true);
  fake.cancelOnchainTransfer.mockResolvedValue();
  vi.mocked(router.push).mockClear();
  vi.mocked(router.replace).mockClear();
});

describe("the on-chain send form", () => {
  const renderForm = async ({
    prefill = null,
    onSubmit = vi
      .fn<(draft: NewOnchainTransferDraft) => Promise<boolean>>()
      .mockResolvedValue(true),
  }: {
    prefill?: { payoutAddress: string; amount: number | null } | null;
    onSubmit?: (draft: NewOnchainTransferDraft) => Promise<boolean>;
  } = {}) => {
    const container = await render(
      <OnchainSendForm
        config={onchainConfigFixture()}
        payableSat={1_000_000}
        prefill={prefill}
        onSubmit={onSubmit}
      />,
    );
    const el = (id: string) => byTestId(container, `onchain-transfer-${id}`);
    return { container, el, onSubmit };
  };

  it("shows the largest amount the balance pays with the fee on top, and steps it among the operator's amounts", async () => {
    const { el } = await renderForm();
    // 1,000,000 sat plus 1 % is out of reach; 500,000 plus 1 % is the most.
    expect(el("amount")?.textContent).toContain("500,000");
    expect(el("fee")?.textContent).toBe("+ 5,000 sat fee");
    expect(disabled(el("amount-up"))).toBe(true);
    await press(el("amount-down"));
    expect(el("amount")?.textContent).toContain("250,000");
    await press(el("amount-down"));
    await press(el("amount-down"));
    expect(el("amount")?.textContent).toContain("100,000");
    expect(disabled(el("amount-down"))).toBe(true);
  });

  it("requests a send to an address of the config's network once, however often Continue is tapped", async () => {
    let finish: (requested: boolean) => void = () => {};
    const onSubmit = vi.fn(
      () => new Promise<boolean>((resolve) => (finish = resolve)),
    );
    const { container, el } = await renderForm({
      prefill: { payoutAddress: MAINNET_ADDRESS, amount: 250_000 },
      onSubmit,
    });
    expect(container.textContent).toContain(en.onchainTransferAddressInvalid);
    expect(disabled(el("continue"))).toBe(true);
    await typeInto(
      byTestId<HTMLInputElement>(container, "onchain-transfer-payoutAddress"),
      REGTEST_ADDRESS,
    );
    await press(el("continue"));
    await press(el("continue"));
    await act(async () => finish(true));
    // The stack still animates the form away after the request went out.
    await press(el("continue"));
    expect(onSubmit).toHaveBeenCalledOnce();
    expect(onSubmit).toHaveBeenCalledWith({
      direction: "send",
      amount: 250_000,
      payoutAddress: REGTEST_ADDRESS,
    });
  });
});

describe("the on-chain receive screen", () => {
  it("explains the wait, the limits, the fee and the refund, and asks the operator once however often it is tapped", async () => {
    let finish: (requested: boolean) => void = () => {};
    fake.requestOnchainTransfer.mockImplementation(
      () => new Promise<boolean>((resolve) => (finish = resolve)),
    );
    fake.config = ready({ feeBasisPoints: 150 });
    const container = await render(<OnchainReceiveScreen />, registryWith());
    expect(container.textContent).toContain(en.onchainReceiveIntroSettlement);
    expect(container.textContent).toContain(
      en.onchainReceiveIntroRange
        .replace("{min}", "100,000 sat")
        .replace("{max}", "2,000,000 sat"),
    );
    expect(container.textContent).toContain(
      en.onchainReceiveIntroFee.replace("{fee}", "1.5%"),
    );
    const show = () => byTestId(container, "onchain-receive-show-address");
    await press(show());
    await press(show());
    await act(async () => finish(true));
    await press(show());
    expect(fake.requestOnchainTransfer).toHaveBeenCalledOnce();
    expect(fake.requestOnchainTransfer).toHaveBeenCalledWith(
      { direction: "receive", amount: null, payoutAddress: "" },
      onchainConfigFixture({ feeBasisPoints: 150 }),
    );
  });

  it("opens the receive still waiting for its deposit instead of asking for another address", async () => {
    const open = onchainTransferViewFixture({
      direction: "receive",
      anyAmount: true,
      phase: "awaitingDeposit",
      payoutAddress: null,
      depositAddress: REGTEST_ADDRESS,
    });
    const registry = registryWith([open]);
    const container = await render(<OnchainReceiveScreen />, registry);
    await press(byTestId(container, "onchain-receive-show-address"));
    await press(byTestId(container, "onchain-receive-show-address"));
    expect(fake.requestOnchainTransfer).not.toHaveBeenCalled();
    expect(router.replace).toHaveBeenCalledOnce();
    expect(router.replace).toHaveBeenCalledWith(
      transferPath(registry, open.id),
    );
  });
});

describe("the on-chain transfer screen", () => {
  const openTransfer = async (
    transfer: OnchainTransferView,
    { records = [transfer] }: { records?: readonly { id: string }[] } = {},
  ) => {
    const registry = registryWith([transfer]);
    fake.records = records;
    testRoute.params = {
      id: paramId(
        "onchainTransfer",
        "id",
        transfer.id,
        registry.get(deviceSaltAtom),
      ),
    };
    const container = await render(<OnchainTransferScreen />, registry);
    const el = (id: string) =>
      byTestId(document.body, `onchain-transfer-${id}`);
    return { container, el, registry };
  };

  it("pays a send that did not go out, and never one paid in this run, before its phase shows it", async () => {
    const send = onchainTransferViewFixture({ phase: "readyToSend" });
    const { el, registry } = await openTransfer(send);
    expect(el("send")?.textContent).toBe(
      en.onchainSendPay.replace("{amount}", "101,000 sat"),
    );
    await press(el("send"));
    expect(fake.sendOnchainTransferPayment).toHaveBeenCalledWith(
      send,
      onchainConfigFixture(),
    );

    await act(async () => registry.set(paidOnchainSendIdsAtom, [send.id]));
    expect(disabled(el("send"))).toBe(true);
    expect(el("cancel")).toBeNull();
    await press(el("send"));
    expect(fake.sendOnchainTransferPayment).toHaveBeenCalledOnce();
  });

  it("offers no send the balance cannot pay, nor one while the config is not known", async () => {
    fake.payableSat = 100_000;
    const send = onchainTransferViewFixture({ phase: "readyToSend" });
    const { container, el } = await openTransfer(send);
    expect(disabled(el("send"))).toBe(true);
    expect(container.textContent).toContain(en.payInsufficient);

    fake.payableSat = 1_000_000;
    fake.config = { status: "loading" };
    document.body.innerHTML = "";
    await openTransfer(send);
    await press(el("send"));
    expect(fake.sendOnchainTransferPayment).not.toHaveBeenCalled();
  });
});
