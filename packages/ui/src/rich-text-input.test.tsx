import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { render } from "../test/render";
import { IconButton } from "./controls";
import { RichTextInput } from "./rich-text-input";

const renderWithSend = (onPress: () => void) =>
  render(
    <RichTextInput
      placeholder="Message"
      empty
      trailing={
        <IconButton
          icon="Send"
          size="sm"
          fullTouchTarget
          accessibilityLabel="Send"
          onPress={onPress}
        />
      }
    />,
  );

const press = async (target: Element | null, type: string) => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  await act(async () => {
    target?.dispatchEvent(event);
  });
  return event;
};

describe("RichTextInput trailing control", () => {
  it("cancels the mousedown that would move focus off the editor", async () => {
    const button = (await renderWithSend(vi.fn())).querySelector("button");
    expect((await press(button, "mousedown")).defaultPrevented).toBe(true);
  });
});
