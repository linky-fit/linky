import {
  makeTestAppRegistry,
  testPlatformPorts,
} from "@linky-fit/linky-core/testing/appRegistry";
import { router } from "expo-router";
import { afterEach, describe, expect, it, vi, type Mock } from "vitest";
import { byTestId, press } from "../../test/dom";
import { render, settle } from "../../test/render";

const fake: {
  dedupe: Mock<() => Promise<void>>;
  exportAppData: Mock<() => void>;
  imported: Mock<(file: unknown) => Promise<void>>;
  picked: { readonly text: () => Promise<string> } | null;
} = vi.hoisted(() => ({
  dedupe: vi.fn(async () => {}),
  exportAppData: vi.fn(),
  imported: vi.fn(async () => {}),
  picked: null,
}));

vi.mock("@linky-fit/linky-core/react/contacts/useDedupeContacts", () => ({
  useDedupeContacts: () => ({
    dedupeContacts: fake.dedupe,
    dedupeContactsIsBusy: false,
  }),
}));
vi.mock("@linky-fit/linky-core/react/settings/useAppDataTransfer", () => ({
  useAppDataTransfer: () => ({
    exportAppData: fake.exportAppData,
    handleImportAppDataFilePicked: fake.imported,
  }),
}));
vi.mock("@linky-fit/linky-core/react/useLinksync", () => ({
  useContactsRepository: () => ({}),
  useWalletRepository: () => ({ allProofs: null }),
}));
vi.mock("@linky-fit/linky-core/react/wallet/useWalletInventory", () => ({
  useWalletInventory: () => ({ operations: [] }),
}));
vi.mock("../platform/appDataFiles", () => ({
  appDataFiles: {
    save: async () => {},
    pickText: async () => fake.picked,
  },
}));

import { AdvancedScreen } from "./AdvancedScreen";

afterEach(() => {
  vi.mocked(router.push).mockClear();
  fake.dedupe.mockClear();
  fake.exportAppData.mockClear();
  fake.imported.mockClear();
});

describe("AdvancedScreen", () => {
  it("opens the tokens, the inspector and Evolu's data by their paths", async () => {
    const container = await render(<AdvancedScreen />);
    await press(byTestId(container, "open-cashuTokens"));
    await press(byTestId(container, "open-advancedInspector"));
    await press(byTestId(container, "open-evoluCurrentData"));
    expect(vi.mocked(router.push).mock.calls.map(([path]) => path)).toEqual([
      "/wallet/tokens",
      "/advanced/inspector",
      "/evolu-current-data",
    ]);
  });

  it("restarts through the lifecycle, which waits for wallet work", async () => {
    const reload = vi.fn();
    const base = testPlatformPorts();
    const registry = makeTestAppRegistry({
      ports: { ...base, lifecycle: { ...base.lifecycle, reload } },
    });
    const container = await render(<AdvancedScreen />, registry);
    await press(byTestId(container, "advanced-reload"));
    expect(reload).toHaveBeenCalledOnce();
  });

  it("dedupes contacts, exports, and imports the picked backup", async () => {
    fake.picked = { text: async () => "{}" };
    const container = await render(<AdvancedScreen />);
    await press(byTestId(container, "advanced-dedupe"));
    await press(byTestId(container, "advanced-export"));
    await press(byTestId(container, "advanced-import"));
    await settle();
    expect(fake.dedupe).toHaveBeenCalledOnce();
    expect(fake.exportAppData).toHaveBeenCalledOnce();
    expect(fake.imported).toHaveBeenCalledWith(fake.picked);
  });
});
