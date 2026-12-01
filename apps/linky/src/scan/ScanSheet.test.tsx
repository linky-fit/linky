import {
  SCAN_DIAGNOSTICS_START,
  scanDiagnosticsAtom,
  scanEntryPointAtom,
  scanIsOpenAtom,
  type ScanEntryPoint,
} from "@linky-fit/linky-core/state/shell/scan";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buttonNamed, press } from "../../test/dom";
import { render } from "../../test/render";
import { testRoute } from "../../test/route";
import { provideScanCommands } from "../../test/scanCommands";
import type { ScanCameraProps } from "./scanCameraProps";
import { createScanOpening, scanOpeningAtom } from "./scanOpening";

const camera = vi.hoisted((): { props: ScanCameraProps | null } => ({
  props: null,
}));
vi.mock("./ScanCamera", () => ({
  ScanCamera: (props: ScanCameraProps) => {
    camera.props = props;
    return null;
  },
}));

import { ScanSheet } from "./ScanSheet";

const openSheet = async (entryPoint: ScanEntryPoint, strict = false) => {
  const registry = makeTestAppRegistry();
  const scan = provideScanCommands(registry);
  registry.set(scanEntryPointAtom, entryPoint);
  registry.set(
    scanOpeningAtom,
    createScanOpening(entryPoint, scan.handleScannedText),
  );
  registry.set(scanIsOpenAtom, true);
  await render(<ScanSheet />, registry, { strict });
  return Object.assign(scan, { registry });
};

const showPage = (visibility: DocumentVisibilityState) =>
  act(async () => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => visibility,
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });

const tile = (name: string) => buttonNamed(document.body, name);

afterEach(() => {
  testRoute.pathname = "/contacts";
  Reflect.deleteProperty(document, "visibilityState");
});

describe("ScanSheet", () => {
  it("offers the send scanner's ways out and reads a picture from the gallery", async () => {
    const scan = await openSheet("send");
    expect(document.body.textContent).toContain("Send");
    expect(
      document.body.querySelector('[data-testid="scan-manual-pay"]'),
    ).not.toBeNull();
    await press(tile("Gallery"));
    expect(scan.onPickScanImage).toHaveBeenCalledOnce();
  });

  it("reads a contact's code without the gallery, as the Vite app does", async () => {
    await openSheet("contacts");
    expect(tile("Type")).not.toBeNull();
    expect(tile("Paste")).not.toBeNull();
    expect(tile("Gallery")).toBeNull();
  });

  it.each([false, true])(
    "hands on the first code the camera decodes, once (Strict Mode: %s)",
    async (strict) => {
      const scan = await openSheet("send", strict);
      const onCode = camera.props?.onCode;
      let finished: boolean[] = [];
      await act(async () => {
        finished = await Promise.all(
          ["npub1first", "npub1first", "npub1second"].map(
            (value) => onCode?.(value) ?? Promise.resolve(false),
          ),
        );
      });
      expect(scan.handleScannedText.mock.calls).toEqual([
        ["npub1first", "send"],
      ]);
      expect(finished).toEqual([true, true, true]);
    },
  );

  it("stops the camera while the page is hidden and starts it again on return, staying open", async () => {
    const scan = await openSheet("send");
    expect(camera.props?.active).toBe(true);
    await showPage("hidden");
    expect(camera.props?.active).toBe(false);
    await showPage("visible");
    expect(camera.props?.active).toBe(true);
    expect(scan.closeScan).not.toHaveBeenCalled();
  });

  it("closes when navigation leaves the screen it was opened on", async () => {
    testRoute.pathname = "/wallet";
    const scan = await openSheet("send");
    await act(async () =>
      scan.registry.set(scanDiagnosticsAtom, SCAN_DIAGNOSTICS_START),
    );
    expect(scan.closeScan).not.toHaveBeenCalled();
    testRoute.pathname = "/wallet/history";
    await act(async () =>
      scan.registry.set(scanDiagnosticsAtom, {
        ...SCAN_DIAGNOSTICS_START,
        reads: 1,
      }),
    );
    expect(scan.closeScan).toHaveBeenCalledOnce();
  });

  it("closes through the scanner's close", async () => {
    const scan = await openSheet("contacts");
    await press(
      document.body.querySelector<HTMLElement>('[aria-label="Close"]'),
    );
    expect(scan.closeScan).toHaveBeenCalledOnce();
  });
});
