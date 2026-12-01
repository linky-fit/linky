import type { OnchainTransferId } from "@linky-fit/linksync";
import { en } from "@linky-fit/linky-core/i18n/en";
import type {
  NewOnchainTransferDraft,
  OnchainTransferView,
} from "@linky-fit/linky-core/lib/onchainTransfers";
import type { OnchainConfigState } from "@linky-fit/linky-core/state/wallet/onchainConfig";
import {
  onchainSendPrefillAtom,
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
  onchainTransferUpdateFixture,
  onchainTransferViewFixture,
  REGTEST_ADDRESS,
  TXID,
} from "@linky-fit/linky-core/testing/onchainTransfers";
import { groupAddress } from "@linky-fit/linky-core/utils/formatting";
import {
  bitcoinPaymentUri,
  type OnchainConfig,
} from "@linky-fit/onchain-transfer";
import * as Clipboard from "expo-clipboard";
import { Redirect, router } from "expo-router";
import { act, useEffect } from "react";
import { Linking } from "react-native";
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
  commandOptions: Array<{ readonly rememberPaidSends?: boolean }>;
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
  commandOptions: [],
}));

vi.mock(
  "@linky-fit/linky-core/react/wallet/useOnchainTransferCommands",
  () => ({
    useOnchainConfig: () => fake.config,
    useOnchainTransfersSync: () => {},
    useOnchainTransferCommands: (
      _operator: unknown,
      options: { readonly rememberPaidSends?: boolean },
    ) => {
      fake.commandOptions.push(options);
      return {
        cancelOnchainTransfer: fake.cancelOnchainTransfer,
        contactSupport: fake.contactSupport,
        requestOnchainTransfer: fake.requestOnchainTransfer,
        sendOnchainTransferPayment: fake.sendOnchainTransferPayment,
      };
    },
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

import { useWalletNavigation } from "../walletNavigation";
import { OnchainTransferRow } from "./OnchainParts";
import { OnchainReceiveScreen } from "./OnchainReceiveScreen";
import { OnchainSendForm, OnchainSendScreen } from "./OnchainSendScreen";
import { OnchainTransferScreen } from "./OnchainTransferScreen";

const ready = (
  overrides: Parameters<typeof onchainConfigFixture>[0] = {},
): OnchainConfigState => ({
  status: "ready",
  config: onchainConfigFixture(overrides),
});

/** A registry whose build knows an operator and whose transfers the sync derived. */
const registryWith = (
  transfers: readonly OnchainTransferView[] = [],
  appVersion = "26.11.0",
) => {
  const base = testPlatformPorts();
  const registry = makeTestAppRegistry({
    ports: testPlatformPorts({ config: { ...base.config, appVersion } }),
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
  fake.commandOptions = [];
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
  vi.mocked(Redirect).mockClear();
});

describe("the on-chain send form", () => {
  const renderForm = async ({
    payableSat = 1_000_000,
    prefill = null,
    onSubmit = vi
      .fn<(draft: NewOnchainTransferDraft) => Promise<boolean>>()
      .mockResolvedValue(true),
  }: {
    payableSat?: number;
    prefill?: { payoutAddress: string; amount: number | null } | null;
    onSubmit?: (draft: NewOnchainTransferDraft) => Promise<boolean>;
  } = {}) => {
    const container = await render(
      <OnchainSendForm
        config={onchainConfigFixture()}
        payableSat={payableSat}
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

  it("tells the least a send takes when the balance pays no amount", async () => {
    const { container, el } = await renderForm({ payableSat: 100_999 });
    expect(el("amount")).toBeNull();
    expect(container.textContent).toContain(
      en.onchainSendMinimum.replace("{min}", "101,000 sat"),
    );
    expect(disabled(el("continue"))).toBe(true);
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

  it("keeps the form for another try when nothing was requested", async () => {
    const onSubmit = vi.fn(async () => false);
    const { el } = await renderForm({
      prefill: { payoutAddress: REGTEST_ADDRESS, amount: null },
      onSubmit,
    });
    await press(el("continue"));
    await press(el("continue"));
    expect(onSubmit).toHaveBeenCalledTimes(2);
  });

  it("continues with a typed amount the send cannot be made for only once the user confirms checking with the recipient", async () => {
    const { container, el, onSubmit } = await renderForm({
      prefill: { payoutAddress: REGTEST_ADDRESS, amount: 123_000 },
    });
    expect(container.textContent).toContain(
      en.onchainSendAmountUnavailable.replace("{amount}", "123,000 sat"),
    );
    expect(disabled(el("continue"))).toBe(true);
    await press(container.querySelector<HTMLElement>('[role="switch"]'));
    await press(el("continue"));
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 500_000 }),
    );
  });
});

describe("the on-chain send screen", () => {
  it("opens with a typed or pasted bitcoin address and its amount, which never go into the path", async () => {
    const registry = registryWith();
    const probe: {
      open: ReturnType<typeof useWalletNavigation>["openScanned"];
    } = { open: () => {} };
    function Probe() {
      const { openScanned } = useWalletNavigation();
      useEffect(() => {
        probe.open = openScanned;
      });
      return null;
    }
    await render(<Probe />, registry);
    await act(async () =>
      probe.open({
        route: "onchainSend",
        payoutAddress: REGTEST_ADDRESS,
        amount: 250_000,
      }),
    );
    expect(registry.get(onchainSendPrefillAtom)).toEqual({
      payoutAddress: REGTEST_ADDRESS,
      amount: 250_000,
    });
    expect(router.push).toHaveBeenCalledWith("/wallet/onchain/send");
  });

  it.each<[string, OnchainConfigState, string, string]>([
    ["loading", { status: "loading" }, en.loading, "26.11.0"],
    [
      "unavailable",
      { status: "unavailable" },
      en.onchainTransferUnavailable,
      "26.11.0",
    ],
    ["paused", ready({ paused: true }), en.onchainTransferPaused, "26.11.0"],
    [
      "too old",
      ready({ minClientVersion: "26.11.1" }),
      en.onchainTransferUpdateRequired.replace("{version}", "26.11.1"),
      "26.11.0",
    ],
  ])(
    "explains when it is %s and offers no amount",
    async (_case, config, copy, appVersion) => {
      fake.config = config;
      const container = await render(
        <OnchainSendScreen />,
        registryWith([], appVersion),
      );
      expect(container.textContent).toContain(copy);
      expect(byTestId(container, "onchain-transfer-amount")).toBeNull();
    },
  );

  it("starts the form over, fields and confirmation, when a link opens another send over it", async () => {
    const registry = registryWith();
    registry.set(onchainSendPrefillAtom, {
      payoutAddress: MAINNET_ADDRESS,
      amount: 123_000,
    });
    const container = await render(<OnchainSendScreen />, registry);
    const el = (id: string) => byTestId(container, `onchain-transfer-${id}`);
    await press(container.querySelector<HTMLElement>('[role="switch"]'));
    expect(
      container.querySelector('[role="switch"]')?.getAttribute("aria-checked"),
    ).toBe("true");

    await act(async () =>
      registry.set(onchainSendPrefillAtom, {
        payoutAddress: REGTEST_ADDRESS,
        amount: 124_000,
      }),
    );
    expect(
      byTestId<HTMLInputElement>(container, "onchain-transfer-payoutAddress")
        ?.value,
    ).toBe(REGTEST_ADDRESS);
    expect(container.textContent).toContain(
      en.onchainSendAmountUnavailable.replace("{amount}", "124,000 sat"),
    );
    expect(
      container.querySelector('[role="switch"]')?.getAttribute("aria-checked"),
    ).toBe("false");
    expect(disabled(el("continue"))).toBe(true);
  });

  it.each([
    ["is not requested", false, 2],
    ["is requested", true, 1],
  ])(
    "takes another link's send only once the request in flight settled, here when it %s",
    async (_case, requested, requests) => {
      let finish: (done: boolean) => void = () => {};
      fake.requestOnchainTransfer.mockImplementationOnce(
        () => new Promise<boolean>((resolve) => (finish = resolve)),
      );
      const registry = registryWith();
      registry.set(onchainSendPrefillAtom, {
        payoutAddress: REGTEST_ADDRESS,
        amount: 250_000,
      });
      const container = await render(<OnchainSendScreen />, registry);
      const el = (id: string) => byTestId(container, `onchain-transfer-${id}`);
      await press(el("continue"));

      await act(async () =>
        registry.set(onchainSendPrefillAtom, {
          payoutAddress: REGTEST_ADDRESS,
          amount: 100_000,
        }),
      );
      expect(el("amount")?.textContent).toContain("250,000");
      await press(el("continue"));
      expect(fake.requestOnchainTransfer).toHaveBeenCalledOnce();

      await act(async () => finish(requested));
      expect(el("amount")?.textContent).toContain(
        requested ? "250,000" : "100,000",
      );
      await press(el("continue"));
      expect(fake.requestOnchainTransfer).toHaveBeenCalledTimes(requests);
      expect(fake.requestOnchainTransfer.mock.calls.at(-1)?.[0]).toEqual({
        direction: "send",
        amount: requested ? 250_000 : 100_000,
        payoutAddress: REGTEST_ADDRESS,
      });
    },
  );

  it("is unavailable to a build without an on-chain operator", async () => {
    const registry = registryWith();
    registry.set(onchainTransfersAtom, null);
    const container = await render(<OnchainSendScreen />, registry);
    expect(container.textContent).toContain(en.onchainTransferUnavailable);
  });

  it("waits for the wallet, then opens with a typed address and requests under the config", async () => {
    fake.loaded = false;
    const registry = registryWith();
    registry.set(onchainSendPrefillAtom, {
      payoutAddress: REGTEST_ADDRESS,
      amount: 100_000,
    });
    const container = await render(<OnchainSendScreen />, registry);
    expect(byTestId(container, "onchain-transfer-amount")).toBeNull();

    fake.loaded = true;
    document.body.innerHTML = "";
    const loaded = await render(<OnchainSendScreen />, registry);
    expect(byTestId(loaded, "onchain-transfer-amount")?.textContent).toContain(
      "100,000",
    );
    await press(byTestId(loaded, "onchain-transfer-continue"));
    expect(fake.requestOnchainTransfer).toHaveBeenCalledWith(
      { direction: "send", amount: 100_000, payoutAddress: REGTEST_ADDRESS },
      onchainConfigFixture(),
    );
    // A requested transfer replaces the form, and a send paid once is never paid again.
    expect(fake.commandOptions.at(-1)).toMatchObject({
      rememberPaidSends: true,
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

  it("is unavailable under an operator taking no receive of any amount", async () => {
    fake.config = ready({ minReceiveAmount: undefined });
    const container = await render(<OnchainReceiveScreen />, registryWith());
    expect(container.textContent).toContain(en.onchainTransferUnavailable);
    expect(byTestId(container, "onchain-receive-show-address")).toBeNull();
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

  it("titles the transfer by its direction and leaves for the wallet when the device holds no such transfer", async () => {
    const send = onchainTransferViewFixture();
    const { container } = await openTransfer(send);
    expect(container.textContent).toContain(en.onchainSendTitle);

    document.body.innerHTML = "";
    await openTransfer(send, { records: [] });
    expect(vi.mocked(Redirect).mock.calls.at(-1)?.[0]).toEqual({
      href: "/wallet",
    });
  });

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

  it("shows the deposit address as a QR and in groups of four, copied by a press and shared, and cancels once after the user confirms", async () => {
    const shareSpy = vi.spyOn((await import("react-native")).Share, "share");
    shareSpy.mockResolvedValue({
      action: "sharedAction",
      activityType: undefined,
    });
    vi.stubGlobal("navigator", { ...navigator, share: vi.fn() });
    const receive = onchainTransferViewFixture({
      direction: "receive",
      phase: "awaitingDeposit",
      payoutAddress: null,
      depositAddress: REGTEST_ADDRESS,
    });
    const { container, el, registry } = await openTransfer(receive);
    expect(container.textContent).toContain(groupAddress(REGTEST_ADDRESS));
    const uri = bitcoinPaymentUri(REGTEST_ADDRESS, 101_000);
    await press(el("deposit-qr"));
    expect(Clipboard.setStringAsync).toHaveBeenLastCalledWith(uri);
    await press(el("deposit-address"));
    expect(Clipboard.setStringAsync).toHaveBeenLastCalledWith(REGTEST_ADDRESS);
    await press(el("deposit-share"));
    expect(shareSpy).toHaveBeenCalledWith({ message: uri });

    await press(el("cancel"));
    expect(fake.cancelOnchainTransfer).not.toHaveBeenCalled();
    await press(el("cancel-confirm"));
    expect(fake.cancelOnchainTransfer).toHaveBeenCalledOnce();
    expect(fake.cancelOnchainTransfer).toHaveBeenCalledWith(receive);

    // The second tap of a double tap lands on Cancel again, behind the closing dialog.
    await press(el("cancel"));
    await act(async () =>
      registry.set(onchainTransfersAtom, [{ ...receive, phase: "cancelled" }]),
    );
    expect(el("cancel-confirm")).toBeNull();
    expect(el("cancel")).toBeNull();
    vi.unstubAllGlobals();
    shareSpy.mockRestore();
  });

  it("opens the payout address in the explorer and only then looks for the payout, and links the payout transaction", async () => {
    const openUrl = vi.spyOn(Linking, "openURL").mockResolvedValue(undefined);
    const sent = onchainTransferViewFixture({
      phase: "completed",
      update: onchainTransferUpdateFixture(onchainTransferViewFixture().id, {
        status: "completed",
        txid: TXID,
      }),
    });
    const { el } = await openTransfer(sent);
    expect(fake.checkPayout).not.toHaveBeenCalled();
    await press(el("payout-explorer"));
    expect(openUrl).toHaveBeenLastCalledWith(
      `https://explorer.example/address/${REGTEST_ADDRESS}`,
    );
    expect(fake.checkPayout).toHaveBeenCalledWith(
      REGTEST_ADDRESS,
      "https://explorer.example",
    );
    await press(el("tx"));
    expect(openUrl).toHaveBeenLastCalledWith(
      `https://explorer.example/tx/${TXID}`,
    );
    openUrl.mockRestore();
  });

  it("shows why a transfer was declined, with the support chat", async () => {
    const denied = onchainTransferViewFixture({
      phase: "denied",
      update: onchainTransferUpdateFixture(onchainTransferViewFixture().id, {
        status: "denied",
        reason: "Out of coins today",
      }),
    });
    const { container, el } = await openTransfer(denied);
    expect(container.textContent).toContain("Out of coins today");
    expect(el("send")).toBeNull();
    await press(el("support"));
    expect(fake.contactSupport).toHaveBeenCalledWith(denied.id);
  });
});

describe("an on-chain transfer row", () => {
  const renderRow = (transfer: OnchainTransferView) =>
    render(<OnchainTransferRow transfer={transfer} />, registryWith());

  it("titles a transfer by its direction, a completed send's amount as a debit, and opens the transfer", async () => {
    const send = onchainTransferViewFixture({ phase: "completed" });
    const registry = registryWith();
    const container = await render(
      <OnchainTransferRow transfer={send} />,
      registry,
    );
    expect(container.textContent).toContain(en.onchainSendHistoryTitle);
    expect(container.textContent).toContain("− 101,000 sat");
    expect(byTestId(container, "onchain-transfer-phase")).toBeNull();
    await press(container.querySelector<HTMLElement>('[role="button"]'));
    expect(router.push).toHaveBeenCalledWith(transferPath(registry, send.id));
  });

  it("puts a running transfer's phase beside its title, and says no money moved for an untouched cancellation", async () => {
    const running = await renderRow(
      onchainTransferViewFixture({
        direction: "receive",
        phase: "awaitingDeposit",
      }),
    );
    expect(running.textContent).toContain(en.onchainReceiveHistoryTitle);
    expect(byTestId(running, "onchain-transfer-phase")?.textContent).toBe(
      en.onchainTransferPhaseAwaitingDeposit,
    );

    document.body.innerHTML = "";
    const cancelled = await renderRow(
      onchainTransferViewFixture({ phase: "cancelled" }),
    );
    expect(cancelled.textContent).toContain(en.onchainTransferNoMoneyMoved);
  });
});
