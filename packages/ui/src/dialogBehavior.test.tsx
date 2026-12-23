import { Keyboard } from "react-native";
import { afterEach, expect, it, vi } from "vitest";
import { render } from "../test/render";
import { useDialogBehavior } from "./dialogBehavior.ts";

afterEach(() => void vi.restoreAllMocks());

function OpenDialog({ open }: { readonly open: boolean }) {
  useDialogBehavior(open, () => {});
  return null;
}

it.each([
  [true, 1],
  [false, 0],
])(
  "puts the phone keyboard away only for an open dialog (%s)",
  async (open, times) => {
    const dismiss = vi.spyOn(Keyboard, "dismiss").mockReturnValue(undefined);
    await render(<OpenDialog open={open} />);
    expect(dismiss).toHaveBeenCalledTimes(times);
  },
);
