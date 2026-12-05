import DateTimePicker, {
  DateTimePickerAndroid,
} from "@react-native-community/datetimepicker";
import { useId, useState } from "react";
import { Keyboard, Platform } from "react-native";
import { Button, IconButton, Pressable } from "./controls";
import { FieldFrame } from "./fields";
import { Icon } from "./icons";
import { Row, Text } from "./layout";
import { Sheet } from "./overlays";
import { fieldStyle } from "./styles";
import {
  dateTimeFieldDate,
  dateTimeFieldValue,
  type DateTimeFieldMode,
} from "./date-time-value";

export interface DateTimeFieldProps {
  label: string;
  /** `datetime` (the default) picks a date and a time, `date` the date alone. */
  mode?: DateTimeFieldMode | undefined;
  /** Local `YYYY-MM-DDTHH:MM`, or `YYYY-MM-DD` in date mode: the value of the web's input of that type. */
  value: string;
  onChangeText: (value: string) => void;
  /** The earliest value the picker offers, in the same format. */
  min?: string | undefined;
  /** Shown while the value names no date. */
  placeholder?: string | undefined;
  /** The label of a button that clears the value; without it the field cannot be emptied. */
  clearLabel?: string | undefined;
  /** The label of the button that takes the date the iOS picker shows for an empty field. */
  confirmLabel: string;
  hint?: string | undefined;
  error?: string | undefined;
  testID?: string | undefined;
}

const DISPLAY: Record<DateTimeFieldMode, Intl.DateTimeFormatOptions> = {
  date: { year: "numeric", month: "short", day: "numeric" },
  datetime: {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  },
};

/**
 * A date, and a time unless in date mode, picked with the platform picker:
 * compact on iOS, a date then a time dialog on Android. Without a value it
 * shows `placeholder`, and a tap opens the picker at today; the value
 * changes only once the user picks a date or, on iOS, confirms the one the
 * picker shows. A touch on the field closes the
 * keyboard of the text field focused before it.
 */
export function DateTimeField({
  label,
  mode = "datetime",
  value,
  onChangeText,
  min,
  placeholder,
  clearLabel,
  confirmLabel,
  hint,
  error,
  testID,
}: DateTimeFieldProps) {
  const id = useId();
  const date = dateTimeFieldDate(value, mode);
  const minimumDate = dateTimeFieldDate(min, mode);
  const [iosPickerStart, setIosPickerStart] = useState<Date | null>(null);
  const background = error ? "$dangerSoft" : "$neutralSoft";
  const pick = (_event: unknown, picked: Date) =>
    onChangeText(dateTimeFieldValue(picked, mode));
  const pickFromSheet = (picked: Date) => {
    setIosPickerStart(null);
    pick(null, picked);
  };
  const openAndroidPicker = () =>
    DateTimePickerAndroid.open({
      mode: "date",
      value: date ?? new Date(),
      ...(minimumDate ? { minimumDate } : {}),
      onValueChange: (event, day) =>
        mode === "date"
          ? pick(event, day)
          : DateTimePickerAndroid.open({
              mode: "time",
              value: day,
              onValueChange: pick,
            }),
    });
  const field =
    Platform.OS === "ios" && date ? (
      <Row
        flex={1}
        minHeight="$control"
        paddingHorizontal="$md"
        borderRadius="$control"
        backgroundColor={background}
        alignItems="center"
      >
        <DateTimePicker
          testID={testID}
          accessibilityLabel={label}
          mode={mode}
          display="compact"
          value={date}
          {...(minimumDate ? { minimumDate } : {})}
          onValueChange={pick}
        />
      </Row>
    ) : (
      <Pressable
        id={id}
        testID={testID}
        aria-label={label}
        {...fieldStyle}
        flex={1}
        backgroundColor={background}
        justifyContent="space-between"
        onPress={() =>
          Platform.OS === "ios"
            ? setIosPickerStart(new Date())
            : openAndroidPicker()
        }
      >
        <Text numberOfLines={1} {...(date ? {} : { color: "$colorMuted" })}>
          {date ? date.toLocaleString([], DISPLAY[mode]) : (placeholder ?? "")}
        </Text>
        <Icon
          name={mode === "date" ? "Calendar" : "Clock"}
          color="$colorMuted"
        />
      </Pressable>
    );
  return (
    <FieldFrame id={id} label={label} hint={hint} error={error}>
      <Row
        gap="$xs"
        alignItems="center"
        onTouchStart={() => Keyboard.dismiss()}
      >
        {field}
        {clearLabel && date ? (
          <IconButton
            icon="X"
            accessibilityLabel={clearLabel}
            onPress={() => onChangeText("")}
          />
        ) : null}
      </Row>
      {iosPickerStart ? (
        <Sheet
          open
          onOpenChange={(open) => {
            if (!open) setIosPickerStart(null);
          }}
          title={label}
        >
          <DateTimePicker
            accessibilityLabel={label}
            mode={mode}
            display="inline"
            value={iosPickerStart}
            {...(minimumDate ? { minimumDate } : {})}
            onValueChange={(_event, picked) => pickFromSheet(picked)}
          />
          <Button onPress={() => pickFromSheet(iosPickerStart)}>
            {confirmLabel}
          </Button>
        </Sheet>
      ) : null}
    </FieldFrame>
  );
}
