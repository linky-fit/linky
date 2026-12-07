import { CashuOperationId } from "@linky-fit/linksync";
import type { StoredOperation, StoredProof } from "@linky-fit/linkshu";
import { createTransferFixture } from "@linky-fit/linky-core/testing/cashuInventory";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { router } from "expo-router";
import { act } from "react";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { testTokenText } from "../../../test/cashuToken";
import { byTestId, press } from "../../../test/dom";
import { render } from "../../../test/render";
import { testRoute } from "../../../test/route";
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

import { CashuTokenScreen } from "./CashuTokenScreen";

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
});
