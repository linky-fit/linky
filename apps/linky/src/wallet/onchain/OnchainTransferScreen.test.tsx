import { createId } from "@linky-fit/linksync";
import {
  onchainSendPaymentRequest,
  type OnchainTransferView,
} from "@linky-fit/linky-core/lib/onchainTransfers";
import { parseCashuPaymentRequestMessage } from "@linky-fit/linky-core/lib/paymentRequestMessage";
import { paymentRequestInFlightAtom } from "@linky-fit/linky-core/state/shell/confirmations";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import {
  onchainConfigFixture,
  REGTEST_ADDRESS,
} from "@linky-fit/linky-core/testing/onchainTransfers";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { act, type ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { byTestId, press } from "../../../test/dom";
import { render } from "../../../test/render";

const transfer: OnchainTransferView = {
  id: createId<"OnchainTransfer">(),
  createdAtSec: 1_700_000_000,
  direction: "send",
  amount: 1_000,
  fee: 10,
  sendAmount: 1_010,
  phase: "waitingForDetails",
  update: null,
  payoutAddress: REGTEST_ADDRESS,
  depositAddress: null,
  operatorPaymentRequest: null,
  foundPayoutTxid: null,
  anyAmount: false,
};
const send = vi.hoisted(() => vi.fn());

vi.mock("../../navigation/AppScreen", () => ({
  AppScreen: ({ children }: { readonly children: ReactNode }) => children,
}));
vi.mock("../../navigation/navigate", () => ({
  useRoute: () => ({ kind: "onchainTransfer", id: transfer.id }),
  useRouteItem: () => ({ _tag: "Found", value: { id: transfer.id } }),
}));
vi.mock("@linky-fit/linksync/react", () => ({ useLiveValue: () => [] }));
vi.mock("@linky-fit/linky-core/react/useLinksync", () => ({
  useOnchainTransfersRepository: () => ({}),
}));
vi.mock("@linky-fit/linky-core/react/wallet/useOnchainTransfers", () => ({
  useOnchainTransfers: () => [transfer],
}));
vi.mock("@linky-fit/linky-core/react/wallet/useOnchainPayoutCheck", () => ({
  useOnchainPayoutCheck: () => vi.fn(),
}));
vi.mock(
  "@linky-fit/linky-core/react/wallet/useOnchainTransferCommands",
  () => ({
    useOnchainConfig: () => ({
      status: "ready",
      config: onchainConfigFixture(),
    }),
  }),
);
vi.mock("@linky-fit/linky-core/react/wallet/useWalletInventory", () => ({
  useWalletBalance: () => ({
    cashuBalanceAfterMelt: 5_000,
    cashuIsBusy: true,
    mintBalances: [],
  }),
}));
vi.mock("./openTransfer", () => ({ useObserveOpenTransfer: vi.fn() }));
vi.mock("./useOnchainCommands", () => ({
  useOnchainCommands: () => ({ sendOnchainTransferPayment: send }),
}));

import { OnchainTransferScreen } from "./OnchainTransferScreen";

it("calls a send on its way only while its own payment runs", async () => {
  const registry = makeTestAppRegistry();
  const screen = await render(<OnchainTransferScreen />, registry);
  const pay = () => byTestId(screen, "onchain-transfer-send");
  expect(screen.textContent).toContain("hasn't gone out yet");
  await press(pay());
  expect(send).toHaveBeenCalledOnce();

  await act(async () => {
    registry.set(
      paymentRequestInFlightAtom,
      parseCashuPaymentRequestMessage(
        onchainSendPaymentRequest(
          transfer,
          onchainConfigFixture().mintUrl,
          makeIdentity().pubkey,
          [],
        ),
      ),
    );
  });
  expect(screen.textContent).toContain("on its way to us");
  await press(pay());
  expect(send).toHaveBeenCalledOnce();
});
