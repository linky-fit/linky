import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { render } from "../test/render";
import { MessageInput } from "./message-input";

const press = (field: Element, key: string) =>
  act(() => {
    field.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
    );
  });

const field = async (
  value: string,
  onEditLast = vi.fn(),
  onEscape?: () => void,
) => {
  const container = await render(
    <MessageInput
      value={value}
      onChangeText={() => {}}
      placeholder="Message"
      onEditLast={onEditLast}
      onEscape={onEscape}
    />,
  );
  const area = container.querySelector("textarea");
  if (area === null) throw new Error("textarea missing");
  return area;
};

describe("MessageInput on the web", () => {
  it("asks to edit the last message on arrow up in an empty field", async () => {
    const onEditLast = vi.fn();
    await press(await field("", onEditLast), "ArrowUp");
    expect(onEditLast).toHaveBeenCalledOnce();
  });

  it("leaves arrow up to the caret once the field has text", async () => {
    const onEditLast = vi.fn();
    await press(await field("Hi", onEditLast), "ArrowUp");
    expect(onEditLast).not.toHaveBeenCalled();
  });

  it("takes Escape only when it has something to drop", async () => {
    const onEscape = vi.fn();
    const seen = vi.fn((event: KeyboardEvent) => event.defaultPrevented);
    window.addEventListener("keydown", seen);
    await press(await field("", undefined, onEscape), "Escape");
    await press(await field(""), "Escape");
    window.removeEventListener("keydown", seen);
    expect(onEscape).toHaveBeenCalledOnce();
    expect(seen.mock.results.map((result) => result.value)).toEqual([
      true,
      false,
    ]);
  });
});
