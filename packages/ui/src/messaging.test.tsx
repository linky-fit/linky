import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { render } from "../test/render";
import { MessageBubble, swipeReplyThreshold } from "./messaging";

let clock = 0;

/** A drag across the bubble's text by `dx` and `dy`, as the touch or mouse events a browser sends. */
const drag = async (
  target: Element,
  {
    dx,
    dy = 0,
    startX = 200,
    pointer = "touch",
    release = true,
    steps = 6,
  }: {
    readonly dx: number;
    readonly dy?: number;
    readonly startX?: number;
    readonly pointer?: "touch" | "mouse";
    readonly release?: boolean;
    readonly steps?: number;
  },
) => {
  const send = (phase: "start" | "move" | "end", x: number, y: number) => {
    const point = { identifier: 1, clientX: x, clientY: y, pageX: x, pageY: y };
    const type =
      pointer === "touch"
        ? `touch${phase}`
        : { start: "mousedown", move: "mousemove", end: "mouseup" }[phase];
    const event = new Event(type, { bubbles: true, cancelable: true });
    // jsdom has no Touch, and the responder system skips moves without a newer time.
    Object.defineProperties(event, {
      timeStamp: { value: (clock += 10) },
      ...(pointer === "touch"
        ? {
            touches: { value: phase === "end" ? [] : [point] },
            changedTouches: { value: [point] },
          }
        : {
            buttons: { value: 1 },
            clientX: { value: x },
            clientY: { value: y },
            pageX: { value: x },
            pageY: { value: y },
          }),
    });
    target.dispatchEvent(event);
  };
  await act(async () => {
    send("start", startX, 300);
    for (let step = 1; step <= steps; step += 1)
      send("move", startX + (dx * step) / steps, 300 + (dy * step) / steps);
    if (release) send("end", startX + dx, 300 + dy);
  });
};

const renderBubble = async () => {
  const reply = vi.fn();
  const container = await render(
    <MessageBubble direction="incoming" onSwipeReply={reply}>
      Swipe me
    </MessageBubble>,
  );
  const text = [...container.querySelectorAll("*")].find(
    (element) =>
      element.children.length === 0 && element.textContent === "Swipe me",
  );
  if (!text) throw new Error("no bubble text");
  const offset = () =>
    Number(
      /translateX\((-?[\d.]+)px\)/u.exec(
        container.querySelector<HTMLElement>("[style*=translateX]")?.style
          .transform ?? "",
      )?.[1] ?? 0,
    );
  return { reply, text, offset };
};

describe("MessageBubble", () => {
  it("follows a touch dragging it right, and replies once the drag passes the threshold", async () => {
    const { reply, text, offset } = await renderBubble();
    await drag(text, { dx: 30, release: false });
    expect(offset()).toBe(30);
    expect(reply).not.toHaveBeenCalled();
    await drag(text, { dx: 150 });
    expect(reply).toHaveBeenCalledOnce();
  });

  it("replies to a flick whose first move is already past the threshold", async () => {
    const { reply, text } = await renderBubble();
    await drag(text, { dx: 120, steps: 1 });
    expect(reply).toHaveBeenCalledOnce();
  });

  it("does not reply to a short drag", async () => {
    const { reply, text } = await renderBubble();
    await drag(text, { dx: swipeReplyThreshold - 8 });
    expect(reply).not.toHaveBeenCalled();
  });

  it.each([
    ["a vertical drag, which scrolls the list", { dx: 30, dy: 120 }],
    ["a drag to the left", { dx: -150 }],
    [
      "a drag from the screen's left edge, the system back gesture",
      { dx: 150, startX: 10 },
    ],
    [
      "a mouse drag, which selects text",
      { dx: 150, pointer: "mouse" as const },
    ],
  ])("leaves %s alone", async (_, gesture) => {
    const { reply, text } = await renderBubble();
    await drag(text, gesture);
    expect(reply).not.toHaveBeenCalled();
  });

  it("does not move without a reply handler", async () => {
    const container = await render(
      <MessageBubble direction="incoming">Still</MessageBubble>,
    );
    expect(
      container.querySelector<HTMLElement>("[style*=touch-action]"),
    ).toBeNull();
  });
});
