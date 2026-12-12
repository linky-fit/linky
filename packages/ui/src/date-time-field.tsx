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

type DateTimeFieldMode = "date" | "datetime";

export interface DateTimeFieldProps {
  label: string;
  mode?: DateTimeFieldMode | undefined;
  value: string;
  onChangeText: (value: string) => void;
  min?: string | undefined;
  placeholder?: string | undefined;
  clearLabel?: string | undefined;
  confirmLabel: string;
  hint?: string | undefined;
  error?: string | undefined;
  testID?: string | undefined;
}

const pad = (n: number) => String(n).padStart(2, "0");
const formatValue = (d: Date, mode: DateTimeFieldMode) => {
  const day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  return mode === "date"
    ? day
    : `${day}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const parseValue = (value: string | undefined, mode: DateTimeFieldMode) => {
  const d = new Date(mode === "date" ? `${value}T00:00` : (value ?? ""));
  return Number.isNaN(d.getTime()) ? undefined : d;
};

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
  const date = parseValue(value, mode);
  const minimumDate = parseValue(min, mode);
  const [iosStart, setIosStart] = useState<Date | null>(null);
  const background = error ? "$dangerSoft" : "$neutralSoft";
  const pick = (_event: unknown, picked: Date) =>
    onChangeText(formatValue(picked, mode));
  const pickFromSheet = (picked: Date) => {
    setIosStart(null);
    pick(null, picked);
  };
  const openAndroid = () =>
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
  return (
    <FieldFrame id={id} label={label} hint={hint} error={error}>
      <Row
        gap="$xs"
        alignItems="center"
        onTouchStart={() => Keyboard.dismiss()}
      >
        {Platform.OS === "ios" && date ? (
          <Row
            flex={1}
            minHeight="$control"
            paddingHorizontal="$md"
            borderRadius="$control"
            backgroundColor={background}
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
              Platform.OS === "ios" ? setIosStart(new Date()) : openAndroid()
            }
          >
            <Text numberOfLines={1} {...(date ? {} : { color: "$colorMuted" })}>
              {date
                ? date.toLocaleString([], DISPLAY[mode])
                : (placeholder ?? "")}
            </Text>
            <Icon
              name={mode === "date" ? "Calendar" : "Clock"}
              color="$colorMuted"
            />
          </Pressable>
        )}
        {clearLabel && date ? (
          <IconButton
            icon="X"
            accessibilityLabel={clearLabel}
            onPress={() => onChangeText("")}
          />
        ) : null}
      </Row>
      {iosStart ? (
        <Sheet
          open
          onOpenChange={(open) => {
            if (!open) setIosStart(null);
          }}
          title={label}
        >
          <DateTimePicker
            accessibilityLabel={label}
            mode={mode}
            display="inline"
            value={iosStart}
            {...(minimumDate ? { minimumDate } : {})}
            onValueChange={(_e, picked) => pickFromSheet(picked)}
          />
          <Button onPress={() => pickFromSheet(iosStart)}>
            {confirmLabel}
          </Button>
        </Sheet>
      ) : null}
    </FieldFrame>
  );
}
