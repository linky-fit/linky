import { createIdFromString, type CashuOperationId } from "@linky-fit/linksync";
import { act, useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { testTokenText } from "../../test/cashuToken";
import { buttonNamed, press } from "../../test/dom";
import { renderIntoDocument } from "../../test/renderIntoDocument";
import { canWriteNfc, writeNfcUri, type NfcWriteResult } from "./nfc";
import { NfcWriteButton } from "./NfcWriteButton";
import type { PushToast } from "@linky-fit/linky-core/state/shell/toasts";
import { useWriteProfileToNfc, useWriteTokenToNfc } from "./useNfcWrite";

interface NfcModule {
  armed: (() => void) | null;
  settle: ((result: NfcWriteResult) => void) | null;
  readonly cancelNfcWrite: () => void;
  readonly pushToast: PushToast;
}

/** The NFC module: one write at a time, settled by the test. */
const nfc = vi.hoisted(
  (): NfcModule => ({
    armed: null,
    settle: null,
    cancelNfcWrite: vi.fn(),
    pushToast: vi.fn(() => () => {}),
  }),
);
vi.mock("./nfc", () => ({
  canWriteNfc: vi.fn(() => true),
  writeNfcUri: vi.fn(
    () =>
      new Promise<NfcWriteResult>((resolve) => {
        nfc.settle = resolve;
      }),
  ),
  onNfcWriteArmed: (listener: () => void) => {
    nfc.armed = listener;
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

it("writes a Linky profile link tied to the npub", async () => {
  const npub =
    "npub1kkht6jvgr8mt4844saf80j5jjwyy6fdy90sxsuxt4hfv8pel499s96jvz8";
  function Probe() {
    const { writeProfile } = useWriteProfileToNfc();
    return <button onClick={() => void writeProfile(npub)}>Write</button>;
  }
  await renderIntoDocument(<Probe />);
  await press(buttonNamed(document.body, "Write"));
  await act(async () => nfc.settle?.({ status: "success" }));
  expect(writeNfcUri).toHaveBeenCalledExactlyOnceWith(
    `https://linky.fit/p/${npub}?nfc=1`,
  );
  expect(nfc.pushToast).toHaveBeenCalledExactlyOnceWith(
    "nfcWriteProfileSuccess",
  );
});

describe("NfcWriteButton", () => {
  it("warns that a write replaces the whole tag before it is pressed", async () => {
    const { container } = await renderIntoDocument(
      <NfcWriteButton>Write</NfcWriteButton>,
    );
    expect(container.textContent).toBe("nfcWriteReplacesAllWrite");
    expect(
      buttonNamed(container, "Write")?.getAttribute("accessibilityhint"),
    ).toBe("nfcWriteReplacesAll");
  });

  it("shows nothing where the device cannot write tags", async () => {
    vi.mocked(canWriteNfc).mockReturnValueOnce(false);
    const { container } = await renderIntoDocument(
      <NfcWriteButton>Write</NfcWriteButton>,
    );
    expect(container.textContent).toBe("");
  });
});

describe("useWriteTokenToNfc", () => {
  it.each<[NfcWriteResult, string]>([
    [{ status: "success" }, "nfcWriteTokenSuccess"],
    [{ status: "cancelled" }, "nfcWriteCancelled"],
    [{ status: "disabled" }, "nfcWriteDisabled"],
    [{ status: "busy" }, "nfcWriteBusy"],
    [{ status: "unsupported" }, "nfcWriteUnsupported"],
    [{ status: "error" }, "nfcWriteFailed"],
    [{ status: "error", message: " tag lost " }, "nfcWriteFailed: tag lost"],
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

  it.each<
    [
      string,
      (write: Awaited<ReturnType<typeof renderTokenWrite>>) => Promise<void>,
    ]
  >([
    [
      "Cancel in the waiting dialog",
      () => press(buttonNamed(document.body, "payCancel")),
    ],
    ["leaving the screen", (write) => write.unmount()],
  ])("%s cancels the write without a toast", async (_, cancel) => {
    const write = await renderTokenWrite();
    await act(async () => nfc.armed?.());
    expect(document.body.textContent).toContain("nfcWriteReadyTitle");
    expect(document.body.textContent).toContain("nfcWriteReplacesAll");
    await cancel(write);
    expect(nfc.cancelNfcWrite).toHaveBeenCalledOnce();
    await write.settle({ status: "cancelled" });
    expect(nfc.pushToast).not.toHaveBeenCalled();
    expect(write.markExternalized).not.toHaveBeenCalled();
  });
});
