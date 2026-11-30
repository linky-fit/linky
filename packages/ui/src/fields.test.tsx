import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "../test/render";
import { IconButton } from "./controls";
import { DateTimeField } from "./date-time-field";
import { TextField } from "./fields";

describe("text inputs on the web", () => {
  it.each([
    ["single-line", "input", false],
    ["multiline", "textarea", true],
  ] as const)(
    "a %s TextField passes spelling and capitalization hints to the %s",
    async (_name, tag, multiline) => {
      const field = (
        await render(
          <TextField
            label="Name"
            multiline={multiline}
            spellCheck={false}
            autoCorrect={false}
            autoCapitalize="none"
          />,
        )
      ).querySelector(tag);
      expect(field?.getAttribute("spellcheck")).toBe("false");
      expect(field?.getAttribute("autocorrect")).toBe("off");
      expect(field?.getAttribute("autocapitalize")).toBe("off");
    },
  );
});

describe("TextField trailing", () => {
  afterEach(() => vi.restoreAllMocks());
  const renderField = async (trailing: React.ReactNode, multiline = false) => {
    const container = await render(
      <TextField label="Search" multiline={multiline} trailing={trailing} />,
    );
    const input = container.querySelector<HTMLElement>("input, textarea");
    if (!input) throw new Error("no input");
    return { container, input, frame: input.parentElement };
  };
  const clear = <IconButton icon="X" size="sm" accessibilityLabel="Clear" />;

  it("keeps the input's text clear of an action inside the field", async () => {
    // jsdom has no layout; the action measures as an `sm` IconButton (32 px).
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 0, 32, 32),
    );
    const { container, input, frame } = await renderField(clear);
    const button = container.querySelector("[aria-label=Clear]");
    expect(frame?.contains(button)).toBe(true);
    expect(getComputedStyle(input).paddingRight).toBe("56px");
    const slot = button?.parentElement;
    expect(slot && getComputedStyle(slot).position).toBe("absolute");
    expect(slot && getComputedStyle(slot).top).toBe("0px");
  });

  it("pins the action to the bottom row of a multiline field", async () => {
    const { container } = await renderField(clear, true);
    const slot = container.querySelector("[aria-label=Clear]")?.parentElement;
    expect(slot && getComputedStyle(slot).bottom).toBe("12px");
    expect(slot && getComputedStyle(slot).top).not.toBe("0px");
  });

  it("renders a string as a suffix inside the field", async () => {
    const { frame } = await renderField("CZK");
    expect(frame?.textContent).toBe("CZK");
  });
});

describe("DateTimeField on the web", () => {
  it.each([
    ["datetime", "datetime-local", "2026-12-01T09:30"],
    ["date", "date", "2026-12-01"],
  ] as const)(
    "a %s field is the browser's %s input",
    async (mode, type, value) => {
      const input = (
        await render(
          <DateTimeField
            label="Due"
            confirmLabel="Done"
            mode={mode}
            value={value}
            onChangeText={() => {}}
          />,
        )
      ).querySelector("input");
      expect(input?.getAttribute("type")).toBe(type);
      expect(input?.value).toBe(value);
    },
  );
});

describe("an optional DateTimeField", () => {
  it("clears its value with the clear button, which an empty field does not show", async () => {
    const onChangeText = vi.fn();
    const field = (value: string) => (
      <DateTimeField
        label="Due"
        confirmLabel="Done"
        mode="date"
        clearLabel="Clear the date"
        value={value}
        onChangeText={onChangeText}
      />
    );
    const container = await render(field("2026-12-01"));
    container
      .querySelector<HTMLElement>('[aria-label="Clear the date"]')
      ?.click();
    expect(onChangeText).toHaveBeenCalledExactlyOnceWith("");
    const empty = await render(field(""));
    expect(empty.querySelector('[aria-label="Clear the date"]')).toBeNull();
  });
});
