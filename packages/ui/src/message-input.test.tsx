import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "../test/render";
import { MessageInput } from "./message-input.web";

const typeInto = (area: HTMLTextAreaElement, value: string) => {
  const setValue = Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    "value",
  )?.set;
  setValue?.call(area, value);
  area.dispatchEvent(new Event("input", { bubbles: true }));
};

const pressEnter = (area: HTMLTextAreaElement, shiftKey = false) =>
  area.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Enter", shiftKey, bubbles: true }),
  );

const finePointer = (matches: boolean) =>
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches })),
  );

afterEach(() => vi.unstubAllGlobals());

describe("MessageInput on the web", () => {
  it("reports typed text and shows its placeholder only while empty", async () => {
    const onChangeText = vi.fn();
    const container = await render(
      <MessageInput
        value=""
        onChangeText={onChangeText}
        placeholder="Message"
      />,
    );
    const area = container.querySelector("textarea");
    if (!area) throw new Error("no textarea");
    expect(area.getAttribute("aria-label")).toBe("Message");
    expect(container.textContent).toContain("Message");
    await act(async () => typeInto(area, "Hello"));
    expect(onChangeText).toHaveBeenCalledWith("Hello");
  });

  it("sends on Enter from a mouse-and-keyboard browser and breaks the line on Shift+Enter", async () => {
    finePointer(true);
    const onSubmit = vi.fn();
    const container = await render(
      <MessageInput
        value="Hi"
        onChangeText={() => {}}
        onSubmit={onSubmit}
        placeholder="Message"
      />,
    );
    const area = container.querySelector("textarea");
    if (!area) throw new Error("no textarea");
    await act(async () => pressEnter(area, true));
    expect(onSubmit).not.toHaveBeenCalled();
    await act(async () => pressEnter(area));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("leaves Enter to break the line on a touch screen", async () => {
    finePointer(false);
    const onSubmit = vi.fn();
    const container = await render(
      <MessageInput
        value="Hi"
        onChangeText={() => {}}
        onSubmit={onSubmit}
        placeholder="Message"
      />,
    );
    const area = container.querySelector("textarea");
    if (!area) throw new Error("no textarea");
    await act(async () => pressEnter(area));
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
