import { describe, expect, it } from "vitest";
import { createAnimatedQrFrames } from "./animatedQr";
import { createScanSession } from "./scanSession";

const token = `cashuB${"o2FtcGh0dHBzOi8vY2FzaHUuY3phdWNzYXRhdIGiYWlIAbqH8lOtAF9hcI".repeat(40)}`;

describe("a scan session", () => {
  it("hands on the first payload once and ignores every later frame", async () => {
    const session = createScanSession();
    const outcomes = await Promise.all(
      ["npub1first", "npub1first", "npub1second"].map(session.receive),
    );

    expect(outcomes).toEqual([
      { _tag: "Payload", payload: "npub1first" },
      { _tag: "Ignored" },
      { _tag: "Ignored" },
    ]);
    expect(await session.receive("npub1third")).toEqual({ _tag: "Ignored" });
  });

  it("ignores empty frames and every frame once closed", async () => {
    const session = createScanSession();
    expect(await session.receive("  ")).toEqual({ _tag: "Ignored" });
    session.close();
    expect(await session.receive("npub1late")).toEqual({ _tag: "Ignored" });
  });

  it("collects an animation's frames into one payload", async () => {
    const frames = await createAnimatedQrFrames(token);
    const session = createScanSession();
    const first = await session.receive(frames.next());
    expect(first).toMatchObject({ _tag: "Collecting", received: 1 });

    const results: string[] = [];
    for (let i = 0; i < frames.total * 4; i += 1) {
      const outcome = await session.receive(frames.next());
      if (outcome._tag === "Payload") results.push(outcome.payload);
    }

    expect(results).toEqual([token]);
  });

  it("hands on one payload when frames of a finished animation arrive together", async () => {
    const frames = await createAnimatedQrFrames(token);
    const session = createScanSession();
    const all = Array.from({ length: frames.total * 4 }, () => frames.next());

    const outcomes = await Promise.all(all.map(session.receive));

    expect(outcomes.filter((outcome) => outcome._tag === "Payload")).toEqual([
      { _tag: "Payload", payload: token },
    ]);
  });

  it("reports a frame that belongs to no animation it can read", async () => {
    const session = createScanSession();
    expect(await session.receive("ur:bytes/1-3/not-bytewords")).toMatchObject({
      _tag: "Rejected",
    });
  });
});
