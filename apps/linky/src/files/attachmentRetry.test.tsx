import * as appLog from "@linky-fit/linky-core/inspector/appLog";
import { decryptPrivateImageDataUri } from "@linky-fit/linky-core/lib/privateImageMessage";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { buttonNamed, press } from "../../test/dom";
import { render } from "../../test/render";
import { ListingImage } from "../collaboration/ListingImage";

vi.mock(
  "@linky-fit/linky-core/lib/privateImageMessage",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@linky-fit/linky-core/lib/privateImageMessage")
    >()),
    decryptPrivateImageDataUri: vi.fn(),
  }),
);
const decrypt = vi.mocked(decryptPrivateImageDataUri);
const photo = {
  type: "linky.private_image.v1",
  url: "https://blossom.example/photo",
  encryptedSha256: "0".repeat(64),
  encryptedSize: 100,
  fileType: "image/jpeg",
  key: "1".repeat(64),
  nonce: "2".repeat(24),
  originalSha256: "3".repeat(64),
  storageEncoding: "raw",
  encryptionAlgorithm: "aes-gcm",
  height: 10,
  width: 400,
} as const;

const pass = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

beforeEach(() => {
  vi.useFakeTimers();
  decrypt.mockReset().mockRejectedValue(new TypeError("Failed to fetch"));
});
afterEach(() => {
  vi.useRealTimers();
});

it("reports why without the message of a foreign error, which may quote the URL", async () => {
  const report = vi.spyOn(appLog, "reportAppLog");
  decrypt
    .mockReset()
    .mockRejectedValueOnce(
      new TypeError("Invalid URL https://user:hunter2@blossom.example"),
    )
    .mockRejectedValueOnce(new Error("chat-image-download-failed"));
  const screen = await render(<ListingImage source={photo} label="Eggs" />);
  await pass(0);
  await press(buttonNamed(screen, "Try again"));
  await pass(0);
  expect(report.mock.calls.map(([row]) => row.payload)).toEqual([
    { attempt: 1, fileType: "image/jpeg", reason: "TypeError" },
    {
      attempt: 2,
      fileType: "image/jpeg",
      reason: "chat-image-download-failed",
    },
  ]);
  report.mockRestore();
});
