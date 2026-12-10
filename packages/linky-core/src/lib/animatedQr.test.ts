import { describe, expect, it } from "vitest";
import { createAnimatedQrFrames, createAnimatedQrReader } from "./animatedQr";

const token = `cashuB${"o2FtcGh0dHBzOi8vY2FzaHUuY3phdWNzYXRhdIGiYWlIAbqH8lOtAF9hcI".repeat(40)}`;

describe("animated QR frames", () => {
  it("reassembles the payload from frames seen out of order", async () => {
    const frames = await createAnimatedQrFrames(token);
    const seen: string[] = [];
    for (let i = 0; i < frames.total; i += 1) seen.push(frames.next());

    const reader = await createAnimatedQrReader();
    let done: string | null = null;
    for (const frame of [...seen].reverse()) {
      const progress = reader.receive(frame);
      if (progress.status === "done") done = progress.payload;
    }

    expect(done).toBe(token);
  });
});
