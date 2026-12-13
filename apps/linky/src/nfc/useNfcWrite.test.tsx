import { createIdFromString, type CashuOperationId } from "@linky-fit/linksync";
import { act, useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { testTokenText } from "../../test/cashuToken";
import { buttonNamed, press } from "../../test/dom";
import { renderIntoDocument } from "../../test/renderIntoDocument";
import type { NfcWriteResult } from "./nfc";
import { useWriteTokenToNfc } from "./useNfcWrite";

const nfc = vi.hoisted(
  (): {
    armed: (() => void) | null;
    settle: ((result: NfcWriteResult) => void) | null;
    readonly cancelNfcWrite: () => void;
    readonly pushToast: () => void;
  } => ({
    armed: null,
    settle: null,
    cancelNfcWrite: vi.fn(),
    pushToast: vi.fn(),
  }),
);
vi.mock("./nfc", () => ({
  writeNfcUri: () =>
    new Promise<NfcWriteResult>((r) => {
      nfc.settle = r;
    }),
  onNfcWriteArmed: (l: () => void) => {
    nfc.armed = l;
    return () => {
      nfc.armed = null;
    };
  },
  cancelNfcWrite: nfc.cancelNfcWrite,
}));
vi.mock("@linky-fit/linky-core/react/shell", async () =>
  (await import("../../test/shellHooks")).shellHooksMock({
    pushToast: nfc.pushToast,
  }),
);

const ID: CashuOperationId = createIdFromString<"CashuOperation">("token");

const renderTokenWrite = async () => {
  const markExternalized = vi.fn(async () => true);
  let writeFn: ((id: CashuOperationId, text: string) => Promise<void>) | null =
    null;
  function Probe() {
    const { writeToken, dialog } = useWriteTokenToNfc(markExternalized);
    useEffect(() => {
      writeFn = writeToken;
    }, [writeToken]);
    return dialog;
  }
  const rendered = await renderIntoDocument(<Probe />);
  if (!writeFn) throw new Error("hook did not render");
  let written = Promise.resolve();
  await act(async () => {
    written = writeFn!(ID, testTokenText);
  });
  return {
    ...rendered,
    markExternalized,
    settle: (result: NfcWriteResult) =>
      act(async () => {
        nfc.settle?.(result);
        await written;
      }),
  };
};

afterEach(() => vi.clearAllMocks());

describe("useWriteTokenToNfc", () => {
  it.each<[NfcWriteResult, string]>([
    [{ status: "success" }, "nfcWriteTokenSuccess"],
    [{ status: "cancelled" }, "nfcWriteCancelled"],
    [{ status: "disabled" }, "nfcWriteDisabled"],
    [{ status: "busy" }, "nfcWriteBusy"],
    [{ status: "unsupported" }, "nfcWriteUnsupported"],
    [{ status: "error" }, "nfcWriteFailed"],
    [{ status: "error", message: " tag lost " }, "nfcWriteFailed: tag lost"],
  ])("%o toasts %s and marks only on success", async (result, toast) => {
    const write = await renderTokenWrite();
    await write.settle(result);
    expect(nfc.pushToast).toHaveBeenCalledExactlyOnceWith(toast);
    expect(write.markExternalized).toHaveBeenCalledTimes(
      result.status === "success" ? 1 : 0,
    );
  });

  it.each<
    [string, (w: Awaited<ReturnType<typeof renderTokenWrite>>) => Promise<void>]
  >([
    [
      "Cancel in the waiting dialog",
      () => press(buttonNamed(document.body, "payCancel")),
    ],
    ["leaving the screen", (w) => w.unmount()],
  ])("%s cancels without a toast", async (_, cancel) => {
    const write = await renderTokenWrite();
    await act(async () => nfc.armed?.());
    expect(document.body.textContent).toContain("nfcWriteReadyTitle");
    await cancel(write);
    expect(nfc.cancelNfcWrite).toHaveBeenCalledOnce();
    await write.settle({ status: "cancelled" });
    expect(nfc.pushToast).not.toHaveBeenCalled();
    expect(write.markExternalized).not.toHaveBeenCalled();
  });
});
