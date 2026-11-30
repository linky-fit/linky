import type { DateTimePickerChangeEvent } from "@react-native-community/datetimepicker";
import { act } from "react";
import { Platform } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "../test/render";
import { DateTimeField } from "./date-time-field.tsx";
import type { DateTimeFieldMode } from "./date-time-value";

interface PickerProps {
  readonly display?: string;
  readonly value: Date;
  readonly onValueChange: (
    event: DateTimePickerChangeEvent,
    date: Date,
  ) => void;
}

const pickers = vi.hoisted(() => {
  const shown: PickerProps[] = [];
  return { shown };
});
vi.mock("@react-native-community/datetimepicker", () => ({
  default: (props: PickerProps) => {
    pickers.shown.push(props);
    return null;
  },
  DateTimePickerAndroid: { open: vi.fn() },
}));

const webOS = Platform.OS;
beforeEach(() => {
  pickers.shown.length = 0;
  Object.assign(Platform, { OS: "ios" });
});
afterEach(() => {
  Object.assign(Platform, { OS: webOS });
});

const field = (
  mode: DateTimeFieldMode,
  onChangeText: (value: string) => void,
) =>
  render(
    <DateTimeField
      label="Due"
      mode={mode}
      placeholder="No due date"
      value=""
      onChangeText={onChangeText}
    />,
  );

const tapField = (container: HTMLElement) =>
  act(async () =>
    container.querySelector<HTMLElement>('[aria-label="Due"]')?.click(),
  );

const lastPicker = () => pickers.shown.at(-1);

describe("an empty DateTimeField on iOS", () => {
  it.each<DateTimeFieldMode>(["date", "datetime"])(
    "in %s mode opens the picker at today and changes nothing until a pick",
    async (mode) => {
      const onChangeText = vi.fn();
      const container = await field(mode, onChangeText);

      await tapField(container);

      expect(lastPicker()?.display).toBe("inline");
      expect(lastPicker()?.value.toDateString()).toBe(
        new Date().toDateString(),
      );
      expect(onChangeText).not.toHaveBeenCalled();
    },
  );

  it("stores the date the user picks", async () => {
    const onChangeText = vi.fn();
    const container = await field("date", onChangeText);
    await tapField(container);

    await act(async () =>
      lastPicker()?.onValueChange(
        { nativeEvent: { timestamp: 0, utcOffset: 0 } },
        new Date(2026, 11, 24),
      ),
    );

    expect(onChangeText).toHaveBeenCalledExactlyOnceWith("2026-12-24");
  });
});
