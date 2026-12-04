/** An `onMouseDown` that keeps the focused input, and the phone keyboard, while a control beside it is pressed; phones move focus on a tap's mousedown, not its pointerdown. */
export const keepInputFocus = (event: { preventDefault: () => void }) =>
  event.preventDefault();
