import type { PrivateImageMessagePayload } from "@linky-fit/linky-core/lib/privateImageMessage";
import { toastsAtom } from "@linky-fit/linky-core/state/shell/toasts";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { act, useEffect } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buttonNamed, press } from "../../test/dom";
import { render, settle } from "../../test/render";
import { saveFile, shareFile } from "../platform/fileExport";
import { PrivateFileBubble } from "./PrivateFileBubble";
import { PrivateImageBubble } from "./PrivateImageBubble";
import { useAttachmentActions } from "./useAttachmentActions";

vi.mock(
  "@linky-fit/linky-core/lib/privateImageMessage",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@linky-fit/linky-core/lib/privateImageMessage")
    >()),
    decryptPrivateImageDataUri: async () => "data:image/jpeg;base64,AA",
  }),
);
vi.mock("../platform/fileExport", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../platform/fileExport")>()),
  canShareFiles: () => true,
  saveFile: vi.fn(),
  shareFile: vi.fn(),
}));
vi.mock("./PdfRenderer", () => ({
  PdfRenderer: ({ onFailed }: { readonly onFailed: () => void }) => {
    useEffect(onFailed, [onFailed]);
    return null;
  },
}));
vi.mock("./ZoomableImage", () => ({ ZoomableImage: () => null }));

const FAILED = "Could not save the file.";
const cancelled = new Error("Share canceled");
const photo: PrivateImageMessagePayload = {
  type: "linky.private_image.v1",
  url: "https://blossom.example/photo",
  encryptedSha256: "0".repeat(64),
  encryptedSize: 100,
  encryptionAlgorithm: "aes-gcm",
  fileType: "image/jpeg",
  key: "1".repeat(64),
  nonce: "2".repeat(24),
  originalSha256: "3".repeat(64),
  storageEncoding: "raw",
};

beforeEach(() => {
  vi.mocked(saveFile).mockReset();
  vi.mocked(shareFile).mockReset();
});

describe("saving from the full-screen viewer", () => {
  const save = async () => {
    const screen = await render(
      <PrivateImageBubble payload={photo} rumorId={null} shown />,
    );
    await settle();
    await act(async () => {
      screen.querySelector("img")?.dispatchEvent(new Event("load"));
    });
    await press(screen.querySelector("[aria-label='Open image']"));
    await press(buttonNamed(document.body, "Save to photos"));
    await settle();
    expect(saveFile).toHaveBeenCalledTimes(1);
  };

  it("says when it failed", async () => {
    vi.mocked(saveFile).mockRejectedValue(new Error("disk full"));
    await save();
    expect(document.body.textContent).toContain(FAILED);
  });

  it("says nothing when the user cancelled", async () => {
    vi.mocked(saveFile).mockRejectedValue(cancelled);
    await save();
    expect(document.body.textContent).not.toContain(FAILED);
  });
});

describe("saving a PDF that cannot be shown", () => {
  const save = async () => {
    const screen = await render(
      <PrivateFileBubble
        payload={{
          ...photo,
          fileType: "application/pdf",
          fileName: "bill.pdf",
        }}
        rumorId={null}
        shown
      />,
    );
    await settle();
    await press(screen.querySelector("button"));
    await press(buttonNamed(document.body, "Save"));
    await settle();
    expect(saveFile).toHaveBeenCalledTimes(1);
  };

  it("keeps saying so after the save", async () => {
    await save();
    expect(document.body.textContent).toContain("Could not load PDF.");
    expect(
      document.body.querySelector("[aria-label='Decrypting PDF…']"),
    ).toBeNull();
  });

  it("says when the save failed", async () => {
    vi.mocked(saveFile).mockRejectedValue(new Error("disk full"));
    await save();
    expect(document.body.textContent).toContain(FAILED);
  });
});

describe("saving from a message's actions", () => {
  function Actions() {
    const actions = useAttachmentActions(photo, null);
    return (
      <>
        <button onClick={actions?.onSave}>Save</button>
        <button onClick={actions?.onShare}>Share</button>
      </>
    );
  }
  const toastsAfter = async (action: "Save" | "Share") => {
    const registry = makeTestAppRegistry();
    const screen = await render(<Actions />, registry);
    await settle();
    await press(buttonNamed(screen, action));
    await settle();
    return registry.get(toastsAtom).map(({ message }) => message);
  };

  it("says when it failed, also as the fallback of a failed share", async () => {
    vi.mocked(saveFile).mockRejectedValue(new Error("disk full"));
    vi.mocked(shareFile).mockRejectedValue(new Error("share-unavailable"));
    expect(await toastsAfter("Save")).toEqual([FAILED]);
    expect(await toastsAfter("Share")).toEqual([FAILED]);
  });

  it("says nothing when the user cancelled", async () => {
    vi.mocked(saveFile).mockRejectedValue(cancelled);
    vi.mocked(shareFile).mockRejectedValue(cancelled);
    expect(await toastsAfter("Save")).toEqual([]);
    expect(await toastsAfter("Share")).toEqual([]);
    expect(saveFile).toHaveBeenCalledTimes(1);
  });
});
