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
  it("drops a picture decoded after a camera frame took the opening's result", async () => {
    const { cameraFrame, decodePicture, handle, run } = await mountScanner();
    await run((scanner) => scanner.openWalletScan());
    await run((scanner) => scanner.onPickScanImage());
    await cameraFrame("lnbc1camera");
    await decodePicture("lnbc1picked");
    expect(handle.mock.calls).toEqual([["lnbc1camera", "send"]]);
  });
});
