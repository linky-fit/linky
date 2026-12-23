import {
  createId,
  makeOnchainTransfersRepository,
  type OnchainTransferRecord,
  type OnchainTransfersRepository,
  type OnchainTransferId,
} from "@linky-fit/linksync";
import { encodeNprofile, encodeNpub } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { RegistryContext } from "@linky-fit/linkstr-react";
import { encodeTransferUpdateColumn } from "@linky-fit/onchain-transfer";
import { Effect, Exit } from "effect";
import React, { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import {
  onchainConfigFixture,
  onchainTransferUpdateFixture,
  REGTEST_ADDRESS,
  TXID,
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

const { enqueueOutbox, setStatus } = vi.hoisted(() => ({
  enqueueOutbox: vi.fn(),
  setStatus: vi.fn(),
}));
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
  useSetStatus: () => setStatus,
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
  useLinkstrCommands: () => ({ enqueueOutbox }),
}));

import { useOnchainTransferCommands } from "@linky-fit/linky-core/react/wallet/useOnchainTransferCommands";
import { installDistribution } from "@linky-fit/linky-core/platform/features";
import {
  useOnchainTransfers,
  useOnchainTransfersShown,
} from "@linky-fit/linky-core/react/wallet/useOnchainTransfers";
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

const receiveDraft = {
  direction: "receive",
  amount: null,
  payoutAddress: "",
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
  shown: boolean;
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
    const shown = useOnchainTransfersShown();
    const app = useOnchainCommands();
    const forgetting = useCommandsForgettingPaidSends();
    const commands = rememberPaidSends ? app : forgetting;
    React.useEffect(() => {
      hook.current = { shown, transfers, commands };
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
  beforeEach(() => {
    setStatus.mockReset();
    enqueueOutbox.mockReset();
    enqueueOutbox.mockResolvedValue(Exit.succeed({ rumorId: "ab".repeat(32) }));
  });
  afterEach(() => {
    installDistribution("unknown");
    payOnchainTransferPaymentRequest.mockReset();
    navigation.push.mockReset();
    navigation.replace.mockReset();
    state.rows = [];
    state.repository = null;
    state.ownNprofile = null;
  });

  it.each([
    ["appStore", false],
    ["testFlight", false],
    ["unknown", false],
    ["iosMarketplace", true],
  ] as const)(
    "checks %s before offering or requesting either direction",
    async (source, enabled) => {
      installDistribution(source);
      state.repository = makeOnchainTransfersRepository(
        makeTestLinkyStore().store,
      );
      state.ownNprofile = encodeNprofile(makeIdentity().pubkey, []);
      const { hook, rendered } = await renderHook();
      expect(hook.current?.shown).toBe(enabled);
      for (const draft of [sendDraft, receiveDraft]) {
        expect(
          await hook.current?.commands.requestOnchainTransfer(
            draft,
            onchainConfigFixture(),
          ),
        ).toBe(enabled);
      }
      expect(Effect.runSync(state.repository.all)).toHaveLength(
        enabled ? 2 : 0,
      );
      expect(navigation.replace).toHaveBeenCalledTimes(enabled ? 2 : 0);
      expect(payOnchainTransferPaymentRequest).toHaveBeenCalledTimes(
        enabled ? 1 : 0,
      );
      await rendered.unmount();
    },
  );

  it("follows a receive started on the web through a refund on TestFlight", async () => {
    installDistribution("web");
    const repository = makeOnchainTransfersRepository(
      makeTestLinkyStore().store,
    );
    state.repository = repository;
    state.ownNprofile = encodeNprofile(makeIdentity().pubkey, []);
    const web = await renderHook();
    await web.hook.current?.commands.requestOnchainTransfer(
      receiveDraft,
      onchainConfigFixture(),
    );
    await web.rendered.unmount();

    installDistribution("testFlight");
    state.rows = Effect.runSync(repository.all);
    const { hook, rendered, tree } = await renderHook();
    const [receive] = state.rows;
    expect(hook.current?.transfers[0]?.phase).toBe("waitingForDetails");
    const refund = onchainTransferUpdateFixture(receive.id, {
      status: "refunded",
      refundTxid: TXID,
    });
    Effect.runSync(
      repository.update(receive.id, {
        updateJson: encodeTransferUpdateColumn(refund),
      }),
    );
    state.rows = Effect.runSync(repository.all);
    await rendered.rerender(tree(true));
    expect(hook.current?.transfers[0]).toMatchObject({
      id: receive.id,
      phase: "refunded",
      update: { refundTxid: TXID },
    });
    await rendered.unmount();
  });

  it("stops the payment once the operator denied or the user cancelled the transfer, even once its page closed", async () => {
    installDistribution("appStore");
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

  it("says what became of a request or cancel that was not queued, without the raw cause", async () => {
    installDistribution("web");
    enqueueOutbox.mockResolvedValue(Exit.die(new Error("SQLITE_FULL")));
    state.repository = makeOnchainTransfersRepository(
      makeTestLinkyStore().store,
    );
    state.rows = storedOnchainSend(createId<"OnchainTransfer">(), "accepted");
    const { hook, rendered } = await renderHook();
    await hook.current?.commands.requestOnchainTransfer(
      sendDraft,
      onchainConfigFixture(),
    );
    expect(setStatus).toHaveBeenLastCalledWith("onchainTransferRequestFailed");
    expect(payOnchainTransferPaymentRequest).not.toHaveBeenCalled();

    const [transfer] = hook.current?.transfers ?? [];
    await hook.current?.commands.cancelOnchainTransfer(transfer);
    expect(setStatus).toHaveBeenLastCalledWith(
      "onchainTransferCancelUnconfirmed",
    );
    await rendered.unmount();
  });

  it("tells the user not to pay again when a sent payment could not be saved", async () => {
    state.rows = storedOnchainSend(createId<"OnchainTransfer">(), "accepted");
    state.repository = makeOnchainTransfersRepository(
      makeTestLinkyStore().store,
    );
    vi.spyOn(state.repository, "update").mockReturnValue(
      Effect.die(new Error("SQLITE_FULL")),
    );
    const { hook, rendered } = await renderHook();
    const [transfer] = hook.current?.transfers ?? [];
    act(() =>
      hook.current?.commands.sendOnchainTransferPayment(
        transfer,
        onchainConfigFixture(),
      ),
    );
    const [, callbacks] = payOnchainTransferPaymentRequest.mock.calls[0] ?? [];
    act(() => callbacks?.onPaid());
    await vi.waitFor(() =>
      expect(setStatus).toHaveBeenLastCalledWith("onchainSendPaidNotSaved"),
    );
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
      const write = vi.spyOn(state.repository, "update");
      act(() => first?.onPaid(true));
      expect(write).not.toHaveBeenCalled();
      write.mockRestore();
      // The rows still show the send unpaid, as before the history catches up.
      expect(first?.isPaymentAuthorized()).toBe(!rememberPaidSends);
      await rendered.unmount();
    }
  });
});
