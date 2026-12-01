import type { ScanEntryPoint } from "@linky-fit/linky-core/state/shell/scan";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { render, settle } from "../../test/render";
import type { PickedScanImage } from "./pickScanImage";
import { scanOpeningAtom } from "./scanOpening";

const picture = vi.hoisted((): { pick: (picked: PickedScanImage) => void } => ({
  pick: () => {},
}));
vi.mock("./pickScanImage", () => ({
  pickScanImage: () =>
    new Promise<PickedScanImage>((resolve) => {
      picture.pick = resolve;
    }),
}));
vi.mock("../contacts/clipboard", () => ({
  readClipboardText: async () => "lnbc1pasted",
}));

import { useScanner } from "./useScanner";

const mountScanner = async () => {
  const handle =
    vi.fn<(text: string, entryPoint?: ScanEntryPoint) => Promise<void>>();
  const seen: ReturnType<typeof useScanner>[] = [];
  function Probe() {
    seen.push(
      useScanner({
        handleScannedText: handle,
        pushToast: () => {},
        t: (key) => key,
      }),
    );
    return null;
  }
  const registry = makeTestAppRegistry();
  await render(<Probe />, registry);
  const run = (step: (current: ReturnType<typeof useScanner>) => unknown) =>
    act(async () => {
      const scanner = seen.at(-1);
      if (scanner !== undefined) await step(scanner);
    });
  const decodePicture = async (text: string) => {
    await act(async () => picture.pick({ _tag: "Code", text }));
    await settle();
  };
  const cameraFrame = (text: string) =>
    act(async () => {
      await registry.get(scanOpeningAtom)?.deliver(text, "camera");
    });
  return { cameraFrame, decodePicture, handle, run };
};

describe("useScanner", () => {
  it("hands a picked picture on with the entry point of the opening it was picked in", async () => {
    const { decodePicture, handle, run } = await mountScanner();
    await run((scanner) => scanner.openReceiveScan());
    await run((scanner) => scanner.onPickScanImage());
    await decodePicture("lnbc1picked");
    expect(handle.mock.calls).toEqual([["lnbc1picked", "receive"]]);
  });

  it("drops a picture decoded after the scanner closed, also when another opening followed", async () => {
    const { decodePicture, handle, run } = await mountScanner();
    await run((scanner) => scanner.openReceiveScan());
    await run((scanner) => scanner.onPickScanImage());
    await run((scanner) => scanner.closeScan());
    await run((scanner) => scanner.openWalletScan());
    await decodePicture("lnbc1picked");
    expect(handle).not.toHaveBeenCalled();
  });

  it("drops a picture decoded after a camera frame took the opening's result", async () => {
    const { cameraFrame, decodePicture, handle, run } = await mountScanner();
    await run((scanner) => scanner.openWalletScan());
    await run((scanner) => scanner.onPickScanImage());
    await cameraFrame("lnbc1camera");
    await decodePicture("lnbc1picked");
    expect(handle.mock.calls).toEqual([["lnbc1camera", "send"]]);
  });

  it("lets the sheet's paste take the opening's result only while nothing else took it", async () => {
    const { cameraFrame, handle, run } = await mountScanner();
    await run((scanner) => scanner.openScan());
    await run((scanner) => scanner.pasteScanValue());
    await cameraFrame("npub1camera");
    expect(handle.mock.calls).toEqual([["lnbc1pasted", "contacts"]]);
  });

  it("hands a paste outside the scanner on with the entry point it names", async () => {
    const { handle, run } = await mountScanner();
    await run((scanner) => scanner.pasteScanValue("receive"));
    expect(handle.mock.calls).toEqual([["lnbc1pasted", "receive"]]);
  });
});
