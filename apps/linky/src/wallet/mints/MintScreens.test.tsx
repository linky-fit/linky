import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { statusAtom } from "@linky-fit/linky-core/state/shell/status";
import { router } from "expo-router";
import { act } from "react";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { buttonNamed, byTestId, press, typeInto } from "../../../test/dom";
import { render } from "../../../test/render";
import { testRoute } from "../../../test/route";
import { deviceSaltAtom } from "../../navigation/deviceSalt";
import { paramId } from "../../navigation/routes";

const OTHER = "https://other.example";

interface Deferral {
  id: string;
  mint: string;
  amount: number;
  tokenText: string | null;
}
const fake: {
  deferredReceives: Deferral[];
  applyDefaultMint: Mock<(mint: string) => Promise<boolean>>;
  discard: Mock<(id: string) => Promise<void>>;
} = vi.hoisted(() => ({
  deferredReceives: [],
  applyDefaultMint: vi.fn(async () => true),
  discard: vi.fn(async () => {}),
}));
vi.mock("@linky-fit/linky-core/react/wallet/useWalletInventory", () => ({
  useWalletInventory: () => ({
    loaded: true,
    proofs: [],
    deferredReceives: fake.deferredReceives,
  }),
}));
vi.mock("@linky-fit/linky-core/react/wallet/useApplyDefaultMint", () => ({
  useApplyDefaultMint: () => fake.applyDefaultMint,
}));
vi.mock("../tokens/useWalletTokens", () => ({
  useWalletTokens: () => ({ discardCashuDeferredReceive: fake.discard }),
}));
vi.mock("../useLinkshuCommands", () => ({
  useLinkshuCommands: () => null,
}));
vi.mock("../../platform/config", () => ({ presetMints: ["https://cashu.cz"] }));
// The mint info is the app owner's; these tests open no store.
vi.mock("@linky-fit/linky-core/state/session/store", async (importOriginal) => {
  const { AsyncResult, Atom } = await import("effect/reactivity");
  return {
    ...(await importOriginal<
      typeof import("@linky-fit/linky-core/state/session/store")
    >()),
    appOwnerIdAtom: Atom.make(AsyncResult.success("owner")),
  };
});
vi.mock(
  "@linky-fit/linky-core/state/wallet/mintInfo",
  async (importOriginal) => {
    const { Atom } = await import("effect/reactivity");
    return {
      ...(await importOriginal<
        typeof import("@linky-fit/linky-core/state/wallet/mintInfo")
      >()),
      mintInfoDedupedAtom: Atom.make([]),
    };
  },
);
vi.mock("@linky-fit/linky-core/react/wallet/useAllowTestMints", () => ({
  useAllowTestMints: () => ({ allowTestMints: true }),
}));
vi.mock("@linky-fit/linky-core/react/wallet/useDefaultMint", () => ({
  useDefaultMintUrl: () => null,
}));
vi.mock("@linky-fit/linky-core/react/wallet/useMintInfo", () => ({
  useDeleteMint: () => vi.fn(),
  useMintIcons: () => ({
    getMintIconUrl: () => ({ url: null, origin: null }),
  }),
  useMintInfoByUrl: () => new Map(),
  useMintRuntime: () => () => null,
  useRefreshMintInfo: () => vi.fn(),
}));

import { MintNewScreen } from "./MintNewScreen";
import { MintScreen } from "./MintScreen";

beforeEach(() => {
  fake.deferredReceives = [];
  fake.applyDefaultMint.mockClear();
  fake.discard.mockClear();
  vi.mocked(router.replace).mockClear();
});

describe("MintNewScreen", () => {
  it("refuses what is not a mint URL and makes a typed host the default mint, then shows it", async () => {
    const registry = makeTestAppRegistry();
    const container = await render(<MintNewScreen />, registry);
    const input = byTestId<HTMLInputElement>(container, "mint-url");
    await typeInto(input, "nohost");
    await press(byTestId(container, "mint-add-submit"));
    expect(registry.get(statusAtom)).toBe("Invalid mint URL.");
    expect(fake.applyDefaultMint).not.toHaveBeenCalled();

    await typeInto(input, "mint.example.com/");
    await press(byTestId(container, "mint-add-submit"));
    expect(fake.applyDefaultMint).toHaveBeenCalledWith(
      "https://mint.example.com",
    );
    expect(vi.mocked(router.replace).mock.calls[0]?.[0]).toMatch(
      /^\/advanced\/mint\/\w+$/,
    );
  });
});

describe("MintScreen", () => {
  const openMint = async (mint: string) => {
    const registry = makeTestAppRegistry();
    testRoute.params = {
      id: paramId("mint", "id", mint, registry.get(deviceSaltAtom)),
    };
    return render(<MintScreen />, registry);
  };

  it("gives up a waiting token only after the warning, once", async () => {
    fake.deferredReceives = [
      { id: "d1", mint: OTHER, amount: 5, tokenText: "cashuBwaiting" },
    ];
    const container = await openMint(OTHER);
    expect(byTestId(container, "mint-deferred-receive")).not.toBeNull();
    await press(buttonNamed(container, "Discard"));
    expect(fake.discard).not.toHaveBeenCalled();
    const discard = [...document.body.querySelectorAll("button")].filter(
      (button) => button.textContent?.trim() === "Discard",
    );
    await act(async () => {
      discard.at(-1)?.click();
      discard.at(-1)?.click();
    });
    expect(fake.discard).toHaveBeenCalledTimes(1);
    expect(fake.discard).toHaveBeenCalledWith("d1");
  });
});
