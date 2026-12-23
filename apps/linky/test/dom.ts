import { act } from "react";

/** The element a screen marks with `testID`, or null. */
export const byTestId = <E extends HTMLElement = HTMLElement>(
  container: HTMLElement,
  testId: string,
) => container.querySelector<E>(`[data-testid="${testId}"]`);

/** Presses an element as a tap would, letting the work it starts settle. */
export const press = (element: HTMLElement | null) =>
  act(async () => {
    element?.click();
    await Promise.resolve();
  });

/** Types `value` into a text field, as React reads a change. */
export const typeInto = (input: HTMLInputElement | null, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set?.call(input, value);
    input?.dispatchEvent(new Event("input", { bubbles: true }));
  });

/** The button whose visible text is `name`. */
export const buttonNamed = (container: HTMLElement, name: string) =>
  [...container.querySelectorAll<HTMLElement>("button")].find(
    (button) => button.textContent?.trim() === name,
  ) ?? null;
