import { CashuOperationId } from "@linky-fit/linksync";
import {
  NonNegativeAmount,
  ProofId,
  ReclaimReport,
  RestoreReport,
  TokenTransfer,
  type RestoreProgress,
} from "@linky-fit/linkshu";
import { RegistryContext } from "@linky-fit/linkstr-react";
import { act, useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderIntoDocument } from "../../../test/renderIntoDocument";
import type {
  RecoverTokensOutcome,
  TokensCommands,
} from "@linky-fit/linky-core/state/wallet/tokens";
import {
  useTokenContactSend as useCoreTokenContactSend,
  useTokenRecovery as useCoreTokenRecovery,
  type UseTokenRecoveryParams,
} from "@linky-fit/linky-core/react/wallet/useWalletTokens";
import { appConfig } from "../../platform/config";
import { makeTestAppRegistry } from "../../../test/webAppRegistry";
import { useWalletTokens } from "./useWalletTokens";

const { fake, inventory, navigation, ui } = vi.hoisted(() => {
  const fake: { current: Partial<TokensCommands> | null } = { current: null };
  const inventory: { transfers: TokenTransfer[] } = { transfers: [] };
  return {
    fake,
    inventory,
    navigation: { push: vi.fn(), replace: vi.fn() },
    ui: { pushToast: vi.fn(), setStatus: vi.fn() },
  };
});
/** The recovery on the configured main mint and the send to a contact opening its chat, as WalletSync and the contacts list wire them. */
const useTokenRecovery = (
  params: Omit<UseTokenRecoveryParams, "mainMintUrl">,
) => useCoreTokenRecovery({ ...params, mainMintUrl: appConfig.mainMintUrl });
const useTokenContactSend = () =>
  useCoreTokenContactSend((id) => navigation.push({ kind: "chat", id }));

vi.mock("../../navigation/navigate", () => ({
  openTab: vi.fn(),
  useNavigate: () => navigation,
  useTabsAtBottom: () => false,
}));

vi.mock("@linky-fit/linky-core/react/shell", async () =>
  (await import("../../../test/shellHooks")).shellHooksMock({
    pushToast: ui.pushToast,
    setStatus: ui.setStatus,
    t: (key) => key,
  }),
);
vi.mock("@linky-fit/linky-core/react/wallet/useWalletInventory", () => ({
  useWalletBalance: () => ({ cashuBalance: 100 }),
  useWalletInventory: () => inventory,
}));
vi.mock("@linky-fit/linky-core/state/wallet/tokens", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@linky-fit/linky-core/state/wallet/tokens")
    >();
  const { AsyncResult, Atom } = await import("effect/reactivity");
  return {
    ...actual,
    tokensCommandsAtom: Atom.readable(() =>
      fake.current === null
        ? AsyncResult.initial()
        : AsyncResult.success(fake.current),
    ),
  };
});

const reclaimed = (
  fields: Partial<ConstructorParameters<typeof ReclaimReport>[0]> = {},
) =>
  new ReclaimReport({
    reclaimedAmount: NonNegativeAmount.make(12),
    reclaimedProofs: [ProofId.make("p1")],
    spentProofs: [],
    unresolvedProofs: [],
    ...fields,
  });

const tokenId = CashuOperationId.orThrow("AQEBAQEBAQEBAQEBAQEBAQ");

const render = async () => {
  type Hooks = ReturnType<typeof useWalletTokens> &
    ReturnType<typeof useTokenRecovery> &
    ReturnType<typeof useTokenContactSend>;
  const hook: { current: Hooks | null } = { current: null };
  const Probe = () => {
    const tokens = {
      ...useWalletTokens(),
      ...useTokenRecovery({
        allowTestMints: true,
        defaultMintUrl: null,
        isMintDeleted: () => false,
        mintInfoDeduped: [],
        readSeenMints: () => [],
        recoverEnvelopes: async () => {},
        rememberSeenMint: () => {},
        walletMints: ["https://mint-a.example"],
      }),
      ...useTokenContactSend(),
    };
    useEffect(() => {
      hook.current = tokens;
    });
    return null;
  };
  const view = await renderIntoDocument(
    <RegistryContext.Provider value={makeTestAppRegistry()}>
      <Probe />
    </RegistryContext.Provider>,
  );
  const current = () => {
    if (hook.current === null) throw new Error("hook not rendered");
    return hook.current;
  };
  return { ...ui, current, view };
};

afterEach(() => {
  fake.current = null;
  inventory.transfers = [];
  vi.clearAllMocks();
});

describe("useWalletTokens", () => {
  it("blocks a duplicate reclaim until the first one finished", async () => {
    let finish = () => {};
    const reclaimTransfer = vi.fn(
      () =>
        new Promise<{
          readonly _tag: "Reclaimed";
          readonly report: ReclaimReport;
        }>((resolve) => {
          finish = () => resolve({ _tag: "Reclaimed", report: reclaimed() });
        }),
    );
    fake.current = { reclaimTransfer };
    const ui = await render();

    const first = ui.current().reclaimCashuTransfer(tokenId);
    await ui.current().reclaimCashuTransfer(tokenId);
    finish();
    await act(() => first);

    expect(reclaimTransfer).toHaveBeenCalledOnce();
    await ui.view.unmount();
  });

  it.each<[RecoverTokensOutcome, string]>([
    [
      {
        _tag: "Restored",
        restore: new RestoreReport({
          restoredAmount: NonNegativeAmount.make(0),
          restoredProofs: 0,
          scannedMints: [],
          unavailableMints: [],
        }),
        reclaim: reclaimed({ reclaimedAmount: NonNegativeAmount.make(0) }),
        incomplete: true,
      },
      "cashuMissingRestoreIncomplete",
    ],
  ])(
    "reports a recovery %o and clears its progress",
    async (outcome, message) => {
      const progress: RestoreProgress = {
        phase: "scanning",
        completedKeysets: 1,
        totalKeysets: 2,
        totalMints: 1,
      };
      const recoverTokens = vi.fn<TokensCommands["recoverTokens"]>(
        async (args, options) => {
          options?.onStarted?.();
          args.onProgress(progress);
          return outcome;
        },
      );
      fake.current = { recoverTokens };
      const ui = await render();

      await act(() => ui.current().restoreMissingTokens());

      expect(recoverTokens.mock.calls[0]?.[0].mints).toContain(
        "https://mint-a.example",
      );
      expect(ui.pushToast).toHaveBeenCalledWith(message);
      expect(ui.current().tokensRestoreProgress).toBeNull();
      expect(ui.current().tokensRestoreIsBusy).toBe(false);
      await ui.view.unmount();
    },
  );
});
