import { en } from "@linky-fit/linky-core/i18n/en";
import { CashuOperationId } from "@linky-fit/linksync";
import type { StoredOperation, StoredProof } from "@linky-fit/linkshu";
import {
  createStoredProofFixture,
  createTransferFixture,
} from "@linky-fit/linky-core/testing/cashuInventory";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { router } from "expo-router";
import { act } from "react";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { testTokenText } from "../../../test/cashuToken";
import { byTestId, press } from "../../../test/dom";
import { render } from "../../../test/render";
import { setTestRouteFocused, testRoute } from "../../../test/route";
import { deviceSaltAtom } from "../../navigation/deviceSalt";
import { paramId } from "../../navigation/routes";

const SEND_ID = "AQEBAQEBAQEBAQEBAQEBAQ";
const TOKEN = testTokenText;

type Id = (id: string) => Promise<void>;
const fake: {
  transfers: StoredOperation[];
  proofs: StoredProof[];
  operationProofs: StoredProof[];
  tokens: {
    tokenWorkIsBusy: boolean;
    cashuBulkCheckIsBusy: boolean;
    checkIssuedCashuTokensAndDeleteClaimed: Mock<
      () => Promise<{ claimed: { amount: number; id: string }[] }>
    >;
    checkSingleIssuedCashuTokenIsClaimed: Mock<
      (id: string) => Promise<boolean>
    >;
    checkAndRefreshCashuToken: Mock<(id: string) => Promise<string>>;
    checkAllCashuTokensAndDeleteInvalid: Mock<() => Promise<void>>;
    deleteCashuToken: Mock<Id>;
    markCashuTokenIssued: Mock<(id: string) => Promise<boolean>>;
    reclaimCashuTransfer: Mock<Id>;
    returnCashuTokenToWallet: Mock<Id>;
  };
  share: Mock<(message: string) => Promise<void>>;
  copy: Mock<(text: string) => Promise<void>>;
} = vi.hoisted(() => ({
  transfers: [],
  proofs: [],
  operationProofs: [],
  tokens: {
    tokenWorkIsBusy: false,
    cashuBulkCheckIsBusy: false,
    checkIssuedCashuTokensAndDeleteClaimed: vi.fn(async () => ({
      claimed: [],
    })),
    checkSingleIssuedCashuTokenIsClaimed: vi.fn(async () => false),
    checkAndRefreshCashuToken: vi.fn(async () => "ok"),
    checkAllCashuTokensAndDeleteInvalid: vi.fn(async () => {}),
    deleteCashuToken: vi.fn(async () => {}),
    markCashuTokenIssued: vi.fn(async () => true),
    reclaimCashuTransfer: vi.fn(async () => {}),
    returnCashuTokenToWallet: vi.fn(async () => {}),
  },
  share: vi.fn(async () => {}),
  copy: vi.fn(async () => {}),
}));
vi.mock("@linky-fit/linky-core/react/wallet/useWalletInventory", () => ({
  useWalletInventory: () => ({
    loaded: true,
    proofs: fake.proofs,
    transfers: fake.transfers,
  }),
  useOperationProofs: () => fake.operationProofs,
  usePendingSendsSpentProofs: () => [],
}));
vi.mock("@linky-fit/linky-core/react/wallet/useWalletTokens", () => ({
  useInspectCashuProofStates: () => null,
}));
vi.mock("./useWalletTokens", () => ({ useWalletTokens: () => fake.tokens }));
vi.mock("@linky-fit/linky-core/react/contacts/useDisplayContacts", () => ({
  useContacts: () => [],
}));
const shareSheet = vi.hoisted(() => ({ available: true }));
vi.mock("../../contacts/clipboard", () => ({
  canShareText: () => shareSheet.available,
  useShareText: () => fake.share,
  useCopyText: () => fake.copy,
}));
vi.mock("../useWalletCommands", () => ({ useWalletCommands: () => null }));
const network = vi.hoisted(() => ({
  ready: true,
  listeners: new Set<() => void>(),
}));
vi.mock("../../shell/useNetworkReady", async () => {
  const { useSyncExternalStore } = await import("react");
  const subscribe = (listener: () => void) => {
    network.listeners.add(listener);
    return () => {
      network.listeners.delete(listener);
    };
  };
  return {
    useNetworkReady: () => ({
      ready: useSyncExternalStore(subscribe, () => network.ready),
      readyCount: 1,
    }),
  };
});
const setNetworkReady = (ready: boolean) =>
  act(() => {
    network.ready = ready;
    network.listeners.forEach((listener) => listener());
  });

import { CashuTokenScreen } from "./CashuTokenScreen";
import { CashuTokensScreen } from "./CashuTokensScreen";

const openToken = async (id = SEND_ID) => {
  const registry = makeTestAppRegistry();
  const routeId = CashuOperationId.fromUnknown(id);
  if (!routeId.ok) throw new Error("bad id");
  testRoute.params = {
    id: paramId(
      "cashuToken",
      "id",
      routeId.value,
      registry.get(deviceSaltAtom),
    ),
  };
  return render(<CashuTokenScreen />, registry);
};

beforeEach(() => {
  fake.transfers = [];
  fake.proofs = [];
  fake.operationProofs = [];
  Object.values(fake.tokens).forEach((value) => {
    if (typeof value === "function") vi.mocked(value).mockClear();
  });
  fake.tokens.checkSingleIssuedCashuTokenIsClaimed.mockResolvedValue(false);
  network.ready = true;
  fake.share.mockClear();
  fake.copy.mockClear();
  vi.mocked(router.replace).mockClear();
  vi.mocked(router.push).mockClear();
});

describe("CashuTokenScreen", () => {
  it("shares an issued token's link and keeps its text off the screen until asked", async () => {
    fake.transfers = [createTransferFixture({ tokenText: TOKEN, amount: 21 })];
    const container = await openToken();
    expect(container.textContent).not.toContain(TOKEN);
    expect(byTestId(container, "token-status")?.textContent).toContain(
      "waiting to be claimed",
    );
    await press(byTestId(container, "token-share"));
    expect(fake.share).toHaveBeenCalledWith(
      expect.stringContaining(`https://linky.fit/cashu/#${TOKEN}`),
    );
    // An issued token stays issued; only a messenger send becomes issued once shared.
    expect(fake.tokens.markCashuTokenIssued).not.toHaveBeenCalled();
  });

  it("offers WhatsApp, a text, an email or copying where the browser has no share sheet", async () => {
    shareSheet.available = false;
    try {
      fake.transfers = [
        createTransferFixture({ tokenText: TOKEN, amount: 21 }),
      ];
      const container = await openToken();
      await press(byTestId(container, "token-share"));
      expect(fake.share).not.toHaveBeenCalled();
      expect(
        [...document.querySelectorAll('[data-testid="share-option"]')].map(
          (row) => row.textContent,
        ),
      ).toEqual([
        en.shareViaWhatsApp,
        en.shareViaSms,
        en.shareViaEmail,
        en.copy,
      ]);
    } finally {
      shareSheet.available = true;
    }
  });

  it("marks a messenger send issued once shared by hand", async () => {
    fake.transfers = [
      createTransferFixture({ tokenText: TOKEN, status: "pending" }),
    ];
    const container = await openToken();
    await press(byTestId(container, "token-share"));
    expect(fake.tokens.markCashuTokenIssued).toHaveBeenCalledTimes(1);
  });

  it("leaves for the token list once the issued token is claimed", async () => {
    fake.transfers = [createTransferFixture({ tokenText: TOKEN })];
    fake.tokens.checkSingleIssuedCashuTokenIsClaimed.mockResolvedValue(true);
    await openToken();
    await act(async () => {
      await Promise.resolve();
    });
    expect(router.replace).toHaveBeenCalledWith("/wallet/tokens");
  });

  it.each([
    ["is not in front", () => act(() => setTestRouteFocused(false))],
    ["is in the background", () => setNetworkReady(false)],
  ])(
    "stops checking for the claim while the screen %s and ignores an answer that arrives then",
    async (_case, leave) => {
      fake.transfers = [createTransferFixture({ tokenText: TOKEN })];
      let answer: (claimed: boolean) => void = () => {};
      fake.tokens.checkSingleIssuedCashuTokenIsClaimed.mockImplementation(
        () =>
          new Promise<boolean>((resolve) => {
            answer = resolve;
          }),
      );
      vi.useFakeTimers();
      try {
        await openToken();
        expect(
          fake.tokens.checkSingleIssuedCashuTokenIsClaimed,
        ).toHaveBeenCalledTimes(1);

        await leave();
        await act(async () => answer(true));
        await act(async () => {
          vi.advanceTimersByTime(30_000);
        });

        expect(router.replace).not.toHaveBeenCalled();
        expect(
          fake.tokens.checkSingleIssuedCashuTokenIsClaimed,
        ).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it("takes an open send back once for a double tap", async () => {
    let finish = () => {};
    fake.tokens.returnCashuTokenToWallet.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    fake.transfers = [createTransferFixture({ tokenText: TOKEN })];
    const container = await openToken();
    const takeBack = byTestId(container, "token-return");
    await press(takeBack);
    await press(takeBack);
    await act(async () => finish());
    expect(fake.tokens.returnCashuTokenToWallet).toHaveBeenCalledTimes(1);
  });

  it("offers to delete a token whose proofs the recipient spent, after a second tap", async () => {
    fake.transfers = [
      createTransferFixture({ tokenText: TOKEN, status: "pending", amount: 5 }),
    ];
    fake.operationProofs = [
      createStoredProofFixture({
        amount: 5,
        state: "spent",
        operationId: SEND_ID,
      }),
    ];
    const container = await openToken();
    expect(byTestId(container, "token-return")).toBeNull();
    const remove = byTestId(container, "token-delete");
    await press(remove);
    expect(fake.tokens.deleteCashuToken).not.toHaveBeenCalled();
    await press(byTestId(container, "token-delete"));
    expect(fake.tokens.deleteCashuToken).toHaveBeenCalledTimes(1);
  });

  it("opens the token list for a path naming no token", async () => {
    const { Redirect } = await import("expo-router");
    vi.mocked(Redirect).mockClear();
    await openToken();
    expect(vi.mocked(Redirect).mock.calls.at(-1)?.[0]).toEqual({
      href: "/wallet/tokens",
    });
  });
});

describe("CashuTokensScreen", () => {
  it("lists the transfers still waiting and checks the issued ones when any proof is out", async () => {
    fake.transfers = [createTransferFixture({ tokenText: TOKEN, amount: 21 })];
    fake.proofs = [
      createStoredProofFixture({
        amount: 21,
        state: "handedOut",
        operationId: SEND_ID,
      }),
      createStoredProofFixture({ id: "BBBBBBBBBBBBBBBBBBBBBB", amount: 79 }),
    ];
    const container = await render(<CashuTokensScreen />);
    const rows = container.querySelectorAll(
      '[data-testid="cashu-transfer-row"]',
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.textContent).toContain("21 sat");
    expect(container.textContent).not.toContain(TOKEN);
    expect(
      fake.tokens.checkIssuedCashuTokensAndDeleteClaimed,
    ).toHaveBeenCalledTimes(1);
    await press(byTestId(container, "tokens-emit"));
    expect(router.push).toHaveBeenCalledWith("/wallet/token/emit");
  });

  it("says when nothing is out", async () => {
    const container = await render(<CashuTokensScreen />);
    expect(container.textContent).toContain("No open transfers.");
    expect(
      fake.tokens.checkIssuedCashuTokensAndDeleteClaimed,
    ).not.toHaveBeenCalled();
  });
});
