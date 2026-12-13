import * as ls from "@linky-fit/linksync";
import * as nostr from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { RegistryContext } from "@linky-fit/linkstr-react";
import type { OnchainOperator } from "@linky-fit/linky-core/utils";
import * as LW from "@linky-fit/linky-core/lib/wallet";
import type { OnchainTransferPaymentOptions } from "@linky-fit/linky-core/state/wallet";
import * as fx from "@linky-fit/linky-core/testing/index";
import * as oc from "@linky-fit/onchain-transfer";
import { Effect, Exit } from "effect";
import React, { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderIntoDocument } from "../../../test/renderIntoDocument";
const { nav, payReq, saveNpub, state } = vi.hoisted(() => {
  const state: {
    operator: OnchainOperator | null;
    rows: readonly ls.OnchainTransferRecord[];
    repo: ls.OnchainTransfersRepository | null;
  } = { operator: null, rows: [], repo: null };
  return {
    nav: {
      push: vi.fn<(r: unknown) => void>(),
      replace: vi.fn<(r: unknown) => void>(),
    },
    payReq:
      vi.fn<
        (
          r: LW.CashuPaymentRequestMessageInfo,
          o: OnchainTransferPaymentOptions,
        ) => void
      >(),
    saveNpub: vi.fn(() => ({ contact: { id: "operator-contact" } })),
    state,
  };
});
const { sh } = vi.hoisted(() => ({
  sh: async () => (await import("../../../test/shellHooks")).shellHooksMock(),
}));
vi.mock("@linky-fit/linky-core/react/misc", async (orig) => {
  const s = await sh();
  return {
    ...(await orig<typeof import("@linky-fit/linky-core/react/misc")>()),
    useTranslation: () => ({
      lang: "en",
      t: (k: string) =>
        k === "onchainSendConfirmSummary" ? "Send {amount}" : k,
    }),
    useDisplayAmounts: s.useDisplayAmounts,
    useSetStatus: s.useSetStatus,
    useOnchainTransferRecords: () => state.rows,
    useOnchainTransfersRepository: () => state.repo ?? {},
    useTransactionRecords: () => [],
  };
});
vi.mock("@linky-fit/linky-core/state/wallet", async (orig) => {
  const { Atom } = await import("effect/reactivity");
  return {
    ...(await orig<typeof import("@linky-fit/linky-core/state/wallet")>()),
    walletCommandsAtom: Atom.make({
      read: () => ({ payOnchainTransferPaymentRequest: payReq }),
    }),
  };
});
vi.mock("@linky-fit/linky-core/react/contacts", async (orig) => ({
  ...(await orig<typeof import("@linky-fit/linky-core/react/contacts")>()),
  useSaveNpubContact: () => saveNpub,
}));
vi.mock("@linky-fit/linky-core/react/wallet", async (orig) => ({
  ...(await orig<typeof import("@linky-fit/linky-core/react/wallet")>()),
  useOwnNprofile: () => null,
}));
vi.mock("../../navigation/navigate", () => ({ useNavigate: () => nav }));
vi.mock("@linky-fit/linkstr-react", async (orig) => ({
  ...(await orig<typeof import("@linky-fit/linkstr-react")>()),
  useLinkstrCommands: () => ({
    enqueueOutbox: async () => Exit.succeed({ rumorId: "ab".repeat(32) }),
  }),
}));
import {
  useOnchainTransferCommands,
  useOnchainTransfers,
} from "@linky-fit/linky-core/react/wallet";
import {
  makeTestAppRegistry,
  testPlatformPorts,
} from "../../../test/webAppRegistry";
import { applyOnchainOperatorUpdate, useOnchainCommands } from "../hooks";
import { OnchainTransfersSync } from "./OnchainParts";
const me = makeIdentity().pubkey;
const op = makeIdentity();
const operator = nostr.Pubkey.make(op.pubkey);
state.operator = { npub: nostr.encodeNpub(op.pubkey), pubkey: op.pubkey };
const seed = (
  id: ls.OnchainTransferId,
  draft: LW.NewOnchainTransferDraft,
  req: string | null,
  status?: "accepted" | "cancelled" | "denied",
) => {
  const repo = ls.makeOnchainTransfersRepository(fx.makeTestLinkyStore().store);
  const planned = LW.planOnchainTransfer({
    draft,
    config: fx.onchainConfigFixture(),
    id,
    nowSec: 1_700_000_000,
    operator,
    userPaymentRequest: req,
  });
  if (!planned) throw new Error("unplannable");
  Effect.runSync(repo.insert(planned.row));
  if (status)
    Effect.runSync(
      repo.update(id, {
        updateJson: oc.encodeTransferUpdateColumn(
          fx.onchainTransferUpdateFixture(id, {
            status,
            revision: status === "accepted" ? 1 : 2,
          }),
        ),
      }),
    );
  return repo;
};
const sendRows = (
  id: ls.OnchainTransferId,
  status: "accepted" | "cancelled" | "denied",
) =>
  Effect.runSync(
    seed(
      id,
      { direction: "send", amount: 100_000, payoutAddress: fx.REGTEST_ADDRESS },
      null,
      status,
    ).all,
  );
const renderHook = async (remember = true) => {
  const hook: {
    current: {
      transfers: readonly LW.OnchainTransferView[];
      commands: ReturnType<typeof useOnchainCommands>;
    } | null;
  } = {
    current: null,
  };
  const Page = (): null => {
    const transfers = useOnchainTransfers();
    const app = useOnchainCommands();
    const raw = useOnchainTransferCommands(state.operator, {
      openChat: nav.push,
      openTransfer: nav.replace,
    });
    const commands = remember ? app : raw;
    React.useEffect(() => {
      hook.current = { transfers, commands };
    });
    return null;
  };
  const ports = testPlatformPorts();
  const reg = makeTestAppRegistry({
    ports: {
      ...ports,
      config: { ...ports.config, onchainOperator: state.operator },
    },
  });
  const tree = (page: boolean) => (
    <RegistryContext.Provider value={reg}>
      <OnchainTransfersSync />
      {page ? <Page /> : null}
    </RegistryContext.Provider>
  );
  return { hook, rendered: await renderIntoDocument(tree(true)), tree };
};
describe("applyOnchainOperatorUpdate", () => {
  it("stores the higher revision when two deliveries for one transfer overlap", async () => {
    const id = ls.createId<"OnchainTransfer">();
    const stored = seed(
      id,
      { direction: "receive", amount: null, payoutAddress: "" },
      "creqAuser",
    );
    const transfers: ls.OnchainTransfersRepository = {
      ...stored,
      byId: (tid) =>
        Effect.tap(stored.byId(tid), () =>
          Effect.promise(() => new Promise((r) => setTimeout(r))),
        ),
    };
    const rx = (msg: oc.OnchainTransferMessage, seq: number) =>
      new nostr.AppMessageReceived({
        messageId: nostr.RumorId.make(seq.toString(16).padStart(64, "0")),
        from: operator,
        app: oc.onchainTransferChannel.app,
        content: oc.onchainTransferChannel.draft(me, msg).content,
        clientId: null,
        sentAt: nostr.UnixSeconds.make(1_700_000_000),
      });
    const seen = fx.onchainTransferUpdateFixture(id, {
      revision: 2,
      status: "fundsSeen",
      depositAddress: fx.REGTEST_ADDRESS,
      confirmations: 1,
    });
    const accepted = fx.onchainTransferUpdateFixture(id, {
      revision: 1,
      depositAddress: fx.REGTEST_ADDRESS,
    });
    await Promise.all([
      applyOnchainOperatorUpdate(rx(seen, 1), { operator, transfers }),
      applyOnchainOperatorUpdate(rx(accepted, 2), { operator, transfers }),
    ]);
    expect(
      oc.decodeTransferUpdateColumn(
        Effect.runSync(stored.byId(id))?.updateJson ?? null,
      ),
    ).toMatchObject({
      revision: 2,
      status: "fundsSeen",
    });
  });
});
describe("useOnchainTransferCommands", () => {
  afterEach(
    () => (
      payReq.mockReset(),
      nav.push.mockReset(),
      nav.replace.mockReset(),
      (state.rows = []),
      (state.repo = null)
    ),
  );
  const startPay = (hook: Awaited<ReturnType<typeof renderHook>>["hook"]) => {
    const [tr] = hook.current?.transfers ?? [];
    act(() =>
      hook.current?.commands.sendOnchainTransferPayment(
        tr,
        fx.onchainConfigFixture(),
      ),
    );
    return { tr, cb: payReq.mock.calls[0]?.[1] };
  };
  it("stops the payment once the operator denied or the user cancelled the transfer, even once its page closed", async () => {
    const id = ls.createId<"OnchainTransfer">();
    state.rows = sendRows(id, "accepted");
    const { hook, rendered, tree } = await renderHook();
    const { tr, cb } = startPay(hook);
    expect(tr?.phase).toBe("readyToSend");
    expect(cb?.isPaymentAuthorized()).toBe(true);
    await rendered.rerender(tree(false));
    for (const status of ["cancelled", "denied"] as const) {
      state.rows = sendRows(id, status);
      await rendered.rerender(tree(false));
      expect(cb?.isPaymentAuthorized()).toBe(false);
    }
    await rendered.unmount();
  });
  it("refuses a second payment of a send paid in this run before the history shows it, where the caller opts in", async () => {
    const id = ls.createId<"OnchainTransfer">();
    state.rows = sendRows(id, "accepted");
    state.repo = ls.makeOnchainTransfersRepository(
      fx.makeTestLinkyStore().store,
    );
    for (const remember of [false, true]) {
      payReq.mockReset();
      const { hook, rendered } = await renderHook(remember);
      const { cb } = startPay(hook);
      act(() => cb?.onPaid());
      expect(cb?.isPaymentAuthorized()).toBe(!remember);
      await rendered.unmount();
    }
  });
});
