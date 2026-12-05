import { decodePaymentRequest } from "@linky-fit/linkshu/payment-request";
import {
  createId,
  makeOnchainTransfersRepository,
  type OnchainTransferRecord,
  type OnchainTransfersRepository,
  type OnchainTransferId,
} from "@linky-fit/linksync";
import { encodeNpub, encodeNprofile } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { RegistryContext } from "@linky-fit/linkstr-react";
import { encodeTransferUpdateColumn } from "@linky-fit/onchain-transfer";
import { Effect, Exit } from "effect";
import React, { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import {
  onchainConfigFixture,
  onchainTransferUpdateFixture,
  REGTEST_ADDRESS,
} from "@linky-fit/linky-core/testing/onchainTransfers";
import { renderIntoDocument } from "../../../test/renderIntoDocument";
import type { OnchainOperator } from "@linky-fit/linky-core/lib/onchainOperator";
import {
  planOnchainTransfer,
  type OnchainTransferView,
} from "@linky-fit/linky-core/lib/onchainTransfers";
import type { CashuPaymentRequestMessageInfo } from "@linky-fit/linky-core/lib/paymentRequestMessage";
import type { OnchainTransferPaymentOptions } from "@linky-fit/linky-core/state/wallet/walletCommands";

const { navigation, payOnchainTransferPaymentRequest, saveNpubContact, state } =
  vi.hoisted(() => {
    const state: {
      operator: OnchainOperator | null;
      ownNprofile: string | null;
      rows: readonly OnchainTransferRecord[];
      repository: OnchainTransfersRepository | null;
    } = { operator: null, ownNprofile: null, rows: [], repository: null };
    return {
      navigation: {
        push: vi.fn<(route: unknown) => void>(),
        replace: vi.fn<(route: unknown) => void>(),
      },
      payOnchainTransferPaymentRequest:
        vi.fn<
          (
            request: CashuPaymentRequestMessageInfo,
            options: OnchainTransferPaymentOptions,
          ) => void
        >(),
      saveNpubContact: vi.fn(() => ({ contact: { id: "operator-contact" } })),
      state,
    };
  });

const { shellHooks } = vi.hoisted(() => ({
  shellHooks: async () =>
    (await import("../../../test/shellHooks")).shellHooksMock({
      t: (key) => (key === "onchainSendConfirmSummary" ? "Send {amount}" : key),
    }),
}));
vi.mock("@linky-fit/linky-core/react/useTranslation", async () => ({
  useTranslation: (await shellHooks()).useTranslation,
}));
vi.mock("@linky-fit/linky-core/react/displayAmounts", async () => ({
  useDisplayAmounts: (await shellHooks()).useDisplayAmounts,
}));
vi.mock("@linky-fit/linky-core/react/shell", async () => ({
  useSetStatus: (await shellHooks()).useSetStatus,
}));
vi.mock("@linky-fit/linky-core/react/useLinksync", () => ({
  useOnchainTransferRecords: () => state.rows,
  useOnchainTransfersRepository: () => state.repository ?? {},
  useTransactionRecords: () => [],
}));
vi.mock(
  "@linky-fit/linky-core/state/wallet/walletCommands",
  async (importOriginal) => {
    const { Atom } = await import("effect/reactivity");
    return {
      ...(await importOriginal<
        typeof import("@linky-fit/linky-core/state/wallet/walletCommands")
      >()),
      walletCommandsAtom: Atom.make({
        read: () => ({ payOnchainTransferPaymentRequest }),
      }),
    };
  },
);
vi.mock("@linky-fit/linky-core/react/contacts/useSaveNpubContact", () => ({
  useSaveNpubContact: () => saveNpubContact,
}));
vi.mock("@linky-fit/linky-core/react/wallet/useOwnNprofile", () => ({
  useOwnNprofile: () => state.ownNprofile,
}));
vi.mock("../../navigation/navigate", () => ({
  useNavigate: () => navigation,
}));
vi.mock("@linky-fit/linkstr-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@linky-fit/linkstr-react")>()),
  useLinkstrCommands: () => ({
    enqueueOutbox: async () => Exit.succeed({ rumorId: "ab".repeat(32) }),
  }),
}));

import { useOnchainTransferCommands } from "@linky-fit/linky-core/react/wallet/useOnchainTransferCommands";
import { useOnchainTransfers } from "@linky-fit/linky-core/react/wallet/useOnchainTransfers";
import {
  makeTestAppRegistry,
  testPlatformPorts,
} from "../../../test/webAppRegistry";
import { OnchainTransfersSync } from "./OnchainTransfersSync";
import { useOnchainCommands } from "./useOnchainCommands";

const operatorIdentity = makeIdentity();
state.operator = {
  npub: encodeNpub(operatorIdentity.pubkey),
  pubkey: operatorIdentity.pubkey,
};

const sendDraft = {
  direction: "send",
  amount: 100_000,
  payoutAddress: REGTEST_ADDRESS,
} as const;

/** The rows of an on-chain send the operator answered with `status`; none for a send still waiting. */
const storedOnchainSend = (
  id: OnchainTransferId,
  status: "accepted" | "cancelled" | "denied" | null,
): readonly OnchainTransferRecord[] => {
  const transfers = makeOnchainTransfersRepository(makeTestLinkyStore().store);
  const planned = planOnchainTransfer({
    draft: sendDraft,
    config: onchainConfigFixture(),
    id,
    nowSec: 1_700_000_000,
    operator: operatorIdentity.pubkey,
    userPaymentRequest: null,
  });
  if (planned === null) throw new Error("unplannable draft");
  Effect.runSync(transfers.insert(planned.row));
  if (status !== null)
    Effect.runSync(
      transfers.update(id, {
        updateJson: encodeTransferUpdateColumn(
          onchainTransferUpdateFixture(id, {
            status,
            revision: status === "accepted" ? 1 : 2,
          }),
        ),
      }),
    );
  return Effect.runSync(transfers.all);
};

interface Hook {
  transfers: readonly OnchainTransferView[];
  commands: ReturnType<typeof useOnchainCommands>;
}

/** The core commands without the app's opt-in to remember the sends paid in this run. */
const useCommandsForgettingPaidSends = () =>
  useOnchainTransferCommands(state.operator, {
    openChat: navigation.push,
    openTransfer: navigation.replace,
  });

/** Renders the app's sync and, while `page` is true, a probe exposing the transfers and the app's commands; `rememberPaidSends: false` takes the core hook without the app's opt-in. */
const renderHook = async ({ rememberPaidSends = true } = {}) => {
  const hook: { current: Hook | null } = { current: null };
  const Page = (): null => {
    const transfers = useOnchainTransfers();
    const app = useOnchainCommands();
    const forgetting = useCommandsForgettingPaidSends();
    const commands = rememberPaidSends ? app : forgetting;
    React.useEffect(() => {
      hook.current = { transfers, commands };
    });
    return null;
  };
  const ports = testPlatformPorts();
  const registry = makeTestAppRegistry({
    ports: {
      ...ports,
      config: { ...ports.config, onchainOperator: state.operator },
    },
  });
  const tree = (page: boolean) => (
    <RegistryContext.Provider value={registry}>
      <OnchainTransfersSync />
      {page ? <Page /> : null}
    </RegistryContext.Provider>
  );
  const rendered = await renderIntoDocument(tree(true));
  return { hook, rendered, tree };
};

describe("useOnchainTransferCommands", () => {
  afterEach(() => {
    payOnchainTransferPaymentRequest.mockReset();
    navigation.push.mockReset();
    navigation.replace.mockReset();
    state.rows = [];
    state.repository = null;
    state.ownNprofile = null;
  });

  it("pays the operator the amount plus the fee right after requesting a send, under the transfer id, and opens the transfer", async () => {
    const repository = makeOnchainTransfersRepository(
      makeTestLinkyStore().store,
    );
    state.repository = repository;
    saveNpubContact.mockClear();
    const { hook, rendered } = await renderHook();

    let requested = false;
    await act(async () => {
      requested =
        (await hook.current?.commands.requestOnchainTransfer(
          sendDraft,
          onchainConfigFixture(),
        )) ?? false;
    });
    expect(requested).toBe(true);
    expect(saveNpubContact).not.toHaveBeenCalled();
    const [stored] = Effect.runSync(repository.all);
    if (stored === undefined) throw new Error("transfer not stored");
    expect(navigation.replace).toHaveBeenCalledWith({
      kind: "onchainTransfer",
      id: stored.id,
    });

    const [request, callbacks] =
      payOnchainTransferPaymentRequest.mock.calls[0] ?? [];
    expect(decodePaymentRequest(request?.encodedRequest ?? "")).toMatchObject({
      amount: 101_000,
      id: stored.id,
      mints: ["https://mint.example"],
    });
    expect(request?.transportPubkeyHex).toBe(operatorIdentity.pubkey);
    expect(callbacks?.recipientName).toBe(
      `${REGTEST_ADDRESS.slice(0, 9)}...${REGTEST_ADDRESS.slice(-8)}`,
    );
    expect(callbacks?.summary).toBe("Send 100000 sat");
    // The payment starts before the sync holds the row, and goes on while the operator has not answered.
    expect(callbacks?.isPaymentAuthorized()).toBe(true);
    state.rows = storedOnchainSend(stored.id, null);
    await rendered.rerender(<></>);
    await rendered.unmount();
  });

  it("stops the payment once the operator denied or the user cancelled the transfer, even once its page closed", async () => {
    const id = createId<"OnchainTransfer">();
    state.rows = storedOnchainSend(id, "accepted");
    const { hook, rendered, tree } = await renderHook();
    const [transfer] = hook.current?.transfers ?? [];
    expect(transfer?.phase).toBe("readyToSend");
    act(() =>
      hook.current?.commands.sendOnchainTransferPayment(
        transfer,
        onchainConfigFixture(),
      ),
    );
    const [, callbacks] = payOnchainTransferPaymentRequest.mock.calls[0] ?? [];
    expect(callbacks?.isPaymentAuthorized()).toBe(true);

    await rendered.rerender(tree(false));
    for (const status of ["cancelled", "denied"] as const) {
      state.rows = storedOnchainSend(id, status);
      await rendered.rerender(tree(false));
      expect(callbacks?.isPaymentAuthorized()).toBe(false);
    }
    await rendered.unmount();
  });

  it("refuses a second payment of a send paid in this run before the history shows it, where the caller opts in", async () => {
    const id = createId<"OnchainTransfer">();
    state.rows = storedOnchainSend(id, "accepted");
    state.repository = makeOnchainTransfersRepository(
      makeTestLinkyStore().store,
    );
    for (const rememberPaidSends of [false, true]) {
      payOnchainTransferPaymentRequest.mockReset();
      const { hook, rendered } = await renderHook({ rememberPaidSends });
      const [transfer] = hook.current?.transfers ?? [];
      act(() =>
        hook.current?.commands.sendOnchainTransferPayment(
          transfer,
          onchainConfigFixture(),
        ),
      );
      const [, first] = payOnchainTransferPaymentRequest.mock.calls[0] ?? [];
      act(() => first?.onPaid());
      // The rows still show the send unpaid, as before the history catches up.
      expect(first?.isPaymentAuthorized()).toBe(!rememberPaidSends);
      await rendered.unmount();
    }
  });

  it("requests a receive of any amount with an amountless payment request, refunded to the sender", async () => {
    const repository = makeOnchainTransfersRepository(
      makeTestLinkyStore().store,
    );
    state.repository = repository;
    state.ownNprofile = encodeNprofile(makeIdentity().pubkey, []);
    const { hook, rendered } = await renderHook();

    let requested = false;
    await act(async () => {
      requested =
        (await hook.current?.commands.requestOnchainTransfer(
          { direction: "receive", amount: null, payoutAddress: "" },
          onchainConfigFixture(),
        )) ?? false;
    });
    expect(requested).toBe(true);
    expect(payOnchainTransferPaymentRequest).not.toHaveBeenCalled();
    const [stored] = Effect.runSync(repository.all);
    expect(stored).toMatchObject({
      direction: "receive",
      amount: 100_000,
      refundToSender: true,
    });
    expect(
      decodePaymentRequest(stored?.userPaymentRequest ?? ""),
    ).toMatchObject({ amount: null, id: stored?.id });
    await rendered.unmount();
  });
});
