import DateTimePicker, {
  DateTimePickerAndroid,
} from "@react-native-community/datetimepicker";
import { useId } from "react";
import { Platform } from "react-native";
import { Pressable } from "./controls";
import { FieldFrame } from "./fields";
import { Icon } from "./icons";
import { Row, Text } from "./layout";
import { fieldStyle } from "./styles";

export interface DateTimeFieldProps {
  label: string;
  /** Local date and time as `YYYY-MM-DDTHH:MM`, the value of a web `datetime-local` input. */
  value: string;
  onChangeText: (value: string) => void;
  /** The earliest value the picker offers, in the same format. */
  min?: string | undefined;
  hint?: string | undefined;
  error?: string | undefined;
  testID?: string | undefined;
}

const DISPLAY: Intl.DateTimeFormatOptions = {
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
};

const pad = (value: number) => String(value).padStart(2, "0");

const toValue = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;

// ECMAScript reads a date-time without an offset as local time.
const toDate = (value: string | undefined): Date | undefined => {
  const date = new Date(value ?? "");
  return Number.isNaN(date.getTime()) ? undefined : date;
};

/** A date and time picked with the platform picker: compact on iOS, a date then a time dialog on Android. */
export function DateTimeField({
  label,
  value,
  onChangeText,
  min,
  hint,
  error,
  testID,
}: DateTimeFieldProps) {
  const id = useId();
  const date = toDate(value) ?? new Date();
  const minimumDate = toDate(min);
  const background = error ? "$dangerSoft" : "$neutralSoft";
  const pick = (_event: unknown, picked: Date) => onChangeText(toValue(picked));
  return (
    <FieldFrame id={id} label={label} hint={hint} error={error}>
      {Platform.OS === "ios" ? (
        <Row
          minHeight="$control"
          paddingHorizontal="$md"
          borderRadius="$control"
          backgroundColor={background}
          alignItems="center"
        >
          <DateTimePicker
            testID={testID}
            accessibilityLabel={label}
            mode="datetime"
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
          backgroundColor={background}
          justifyContent="space-between"
          onPress={() =>
            DateTimePickerAndroid.open({
              mode: "date",
              value: date,
              ...(minimumDate ? { minimumDate } : {}),
              onValueChange: (_event, day) =>
                DateTimePickerAndroid.open({
                  mode: "time",
                  value: day,
                  onValueChange: pick,
                }),
            })
          }
        >
          <Text numberOfLines={1}>{date.toLocaleString([], DISPLAY)}</Text>
          <Icon name="Clock" color="$colorMuted" />
        </Pressable>
      )}
    </FieldFrame>
  );
}
