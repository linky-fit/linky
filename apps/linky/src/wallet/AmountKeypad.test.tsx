import type { AmountInput } from "@linky-fit/linky-core/react/wallet/useAmountInputKeypad";
import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { setTestRouteFocused } from "../../test/route";
import { AmountKeypad } from "./AmountKeypad";

const inputWith = (onKeyPress: (key: string) => void): AmountInput => ({
  decimalKeyEnabled: false,
  inputDisplayValue: null,
  onKeyPress,
  pasteFromClipboard: async () => false,
});

const type = (key: string, target: EventTarget = window) =>
  act(() => {
    target.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
    );
  });

describe("AmountKeypad", () => {
  it("takes digits and Backspace from the keyboard", async () => {
    const onKeyPress = vi.fn();
    await render(<AmountKeypad amount="0" input={inputWith(onKeyPress)} />);
    await type("4");
    await type("2");
    await type("Backspace");
    await type("x");
    expect(onKeyPress.mock.calls).toEqual([["4"], ["2"], ["⌫"]]);
  });

  it("leaves typing in a field to the field", async () => {
    const onKeyPress = vi.fn();
    await render(
      <AmountKeypad
        amount="0"
        input={inputWith(onKeyPress)}
        below={<textarea />}
      />,
    );
    const note = document.querySelector("textarea");
    if (note === null) throw new Error("note missing");
    await type("4", note);
    expect(onKeyPress).not.toHaveBeenCalled();
  });

  it("ignores the keyboard on a screen in the background", async () => {
    setTestRouteFocused(false);
    const onKeyPress = vi.fn();
    await render(<AmountKeypad amount="0" input={inputWith(onKeyPress)} />);
    await type("4");
    expect(onKeyPress).not.toHaveBeenCalled();
  });
});
