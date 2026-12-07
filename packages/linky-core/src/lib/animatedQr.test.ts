import { describe, expect, it } from "vitest";
import {
  createAnimatedQrFrames,
  createAnimatedQrReader,
  isAnimatedQrFrame,
} from "./animatedQr";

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

  it("refuses to mix two animations together", async () => {
    // Both are multi-part; only their checksums tell them apart.
    const other = await createAnimatedQrFrames(`${token}-and-then-some`);
    const reader = await createAnimatedQrReader();
    expect(
      reader.receive((await createAnimatedQrFrames(token)).next()).status,
    ).toBe("collecting");

    expect(reader.receive(other.next()).status).toBe("rejected");
  });

  it("knows a plain payload is not a frame", () => {
    expect(isAnimatedQrFrame(token)).toBe(false);
    expect(isAnimatedQrFrame("lnbc1...")).toBe(false);
    expect(isAnimatedQrFrame("ur:bytes/1-16/lpadbe")).toBe(true);
  });
});
