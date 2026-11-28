import { describe, expect, it } from "vitest";
import { chatAttachmentErrorKey } from "@linky-fit/linky-core/lib/privateImageMessage";
import { getChatAttachmentRejection } from "./privateImageUpload";

describe("chat attachment size checks", () => {
  const fileOfSize = (bytes: number, name: string, type: string) =>
    new File([new Uint8Array(bytes)], name, { type });

  it("accepts a PDF up to 2 MB and rejects a larger one", () => {
    expect(
      getChatAttachmentRejection(
        fileOfSize(2 * 1024 * 1024, "a.pdf", "application/pdf"),
      ),
    ).toBeNull();
    expect(
      getChatAttachmentRejection(
        fileOfSize(2 * 1024 * 1024 + 1, "a.pdf", "application/pdf"),
      ),
    ).toBe("chatPdfTooLarge");
    expect(
      getChatAttachmentRejection(fileOfSize(1, "a.txt", "text/plain")),
    ).toBe("chatAttachmentUnsupported");
  });

  it("maps pipeline size errors to i18n keys", () => {
    expect(chatAttachmentErrorKey(new Error("chat-image-too-large"))).toBe(
      "chatImageTooLarge",
    );
    expect(chatAttachmentErrorKey(new Error("upload-failed:413"))).toBeNull();
  });
});
