import { createId } from "@linky-fit/linksync";
import type { ManualPayContact } from "@linky-fit/linky-core/lib/manualPayTarget";
import {
  scanCommandsAtom,
  type ScanCommands,
} from "@linky-fit/linky-core/state/shell/scan";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { router } from "expo-router";
import { act } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { byTestId, press, typeInto } from "../../test/dom";
import { render } from "../../test/render";

const contacts: { list: ManualPayContact[] } = vi.hoisted(() => ({
  list: [],
}));
vi.mock("@linky-fit/linky-core/react/contacts/useDisplayContacts", () => ({
  useContacts: () => contacts.list,
}));

import { ManualPayScreen } from "./ManualPayScreen";

let settleScan = () => {};
const handleScannedText = vi.fn<ScanCommands["handleScannedText"]>(
  () =>
    new Promise<void>((resolve) => {
      settleScan = resolve;
    }),
);

const renderScreen = async () => {
  const registry = makeTestAppRegistry();
  const commands: ScanCommands = {
    closeScan: () => {},
    cycleScanCamera: () => {},
    handleScannedText,
    onPickScanImage: () => {},
    openReceiveScan: () => {},
    openScan: () => {},
    openWalletScan: () => {},
    pasteScanValue: async () => {},
  };
  registry.set(scanCommandsAtom, { read: () => commands });
  return render(<ManualPayScreen />, registry);
};

const submit = async (container: HTMLElement, text: string) => {
  await typeInto(
    byTestId<HTMLInputElement>(container, "manual-pay-input"),
    text,
  );
  await press(byTestId(container, "manual-pay-continue"));
  await act(async () => settleScan());
};

describe("ManualPayScreen", () => {
  beforeEach(() => {
    contacts.list = [
      {
        id: createId<"Contact">(),
        name: "Bob",
        lnAddress: "bob@example.com",
        npub: null,
      },
    ];
    handleScannedText.mockClear();
    vi.mocked(router.push).mockClear();
  });

  it("expands a bare alias to linky.fit and says so before it is sent", async () => {
    const container = await renderScreen();
    await typeInto(
      byTestId<HTMLInputElement>(container, "manual-pay-input"),
      "alice",
    );
    expect(container.textContent).toContain("alice@linky.fit");
    await submit(container, "alice");
    expect(handleScannedText).toHaveBeenCalledWith("alice@linky.fit");
  });

  it("pays a typed lightning address as itself even when a contact has it, and an invoice as typed", async () => {
    const container = await renderScreen();
    await submit(container, "bob@example.com");
    await submit(container, "lnbc10n1invoice");
    expect(handleScannedText.mock.calls).toEqual([
      ["bob@example.com"],
      ["lnbc10n1invoice"],
    ]);
  });

  it("opens the pay screen of a contact typed by name", async () => {
    const container = await renderScreen();
    await submit(container, "bob");
    expect(handleScannedText).not.toHaveBeenCalled();
    expect(router.push).toHaveBeenCalledWith(
      expect.stringMatching(/^\/contact\/[^/]+\/pay$/),
    );
  });

  it("waits for the wallet's owner before it sends anything", async () => {
    const container = await render(<ManualPayScreen />, makeTestAppRegistry());
    await typeInto(
      byTestId<HTMLInputElement>(container, "manual-pay-input"),
      "lnbc10n1invoice",
    );
    expect(
      byTestId(container, "manual-pay-continue")?.hasAttribute("disabled"),
    ).toBe(true);
  });

  it("sends a double tap once", async () => {
    const container = await renderScreen();
    await typeInto(
      byTestId<HTMLInputElement>(container, "manual-pay-input"),
      "lnbc10n1invoice",
    );
    const continueButton = byTestId(container, "manual-pay-continue");
    await act(async () => {
      continueButton?.click();
      continueButton?.click();
    });
    await act(async () => settleScan());
    expect(handleScannedText).toHaveBeenCalledTimes(1);
  });
});
