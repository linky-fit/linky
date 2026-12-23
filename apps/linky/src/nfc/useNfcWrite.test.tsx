import { createIdFromString, type CashuOperationId } from "@linky-fit/linksync";
import { act, useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { testTokenText } from "../../test/cashuToken";
import { renderIntoDocument } from "../../test/renderIntoDocument";
import type { NfcWriteResult } from "./nfc";
import type { PushToast } from "@linky-fit/linky-core/state/shell/toasts";
import { useWriteTokenToNfc } from "./useNfcWrite";

interface NfcModule {
  settle: ((result: NfcWriteResult) => void) | null;
  readonly pushToast: PushToast;
}

/** The NFC module: one write at a time, settled by the test. */
const nfc = vi.hoisted(
  (): NfcModule => ({
    settle: null,
    pushToast: vi.fn(() => () => {}),
  }),
);
vi.mock("./nfc", () => ({
  canWriteNfc: () => true,
  writeNfcUri: vi.fn(
    () =>
      new Promise<NfcWriteResult>((resolve) => {
        nfc.settle = resolve;
      }),
  ),
  onNfcWriteArmed: () => () => {},
  cancelNfcWrite: () => {},
}));
vi.mock("@linky-fit/linky-core/react/shell", async () =>
  (await import("../../test/shellHooks")).shellHooksMock({
    pushToast: nfc.pushToast,
  }),
);

const ID: CashuOperationId = createIdFromString<"CashuOperation">("token");

const renderTokenWrite = async () => {
  const markExternalized = vi.fn(async () => true);
  const probe: {
    current: ((id: CashuOperationId, text: string) => Promise<void>) | null;
  } = { current: null };
  function Probe() {
    const { writeToken, dialog } = useWriteTokenToNfc(markExternalized);
    useEffect(() => {
      probe.current = writeToken;
    }, [writeToken]);
    return dialog;
  }
  const rendered = await renderIntoDocument(<Probe />);
  const writeToken = probe.current;
  if (writeToken === null) throw new Error("hook did not render");
  let written = Promise.resolve();
  await act(async () => {
    written = writeToken(ID, testTokenText);
  });
  const settle = (result: NfcWriteResult) =>
    act(async () => {
      nfc.settle?.(result);
      await written;
    });
  return { ...rendered, markExternalized, settle };
};

afterEach(() => {
  vi.clearAllMocks();
});

describe("useWriteTokenToNfc", () => {
  it.each<[NfcWriteResult, string]>([
    [{ status: "success" }, "nfcWriteTokenSuccess"],
    [{ status: "error" }, "nfcWriteFailed"],
  ])(
    "%o toasts %s and marks the token only on success",
    async (result, toast) => {
      const write = await renderTokenWrite();
      await write.settle(result);
      expect(nfc.pushToast).toHaveBeenCalledExactlyOnceWith(toast);
      expect(write.markExternalized).toHaveBeenCalledTimes(
        result.status === "success" ? 1 : 0,
      );
    },
  );
});
