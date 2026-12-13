import DateTimePicker, {
  DateTimePickerAndroid,
} from "@react-native-community/datetimepicker";
import { useId, useState } from "react";
import { Keyboard, Platform } from "react-native";
import { Button, CloseBtn, FieldFrame, Pressable, Sheet } from "./components";
import { Icon, Row, Text } from "./layout";
import { fieldStyle, type Opt, type WithTest } from "./styles";

type DateTimeFieldMode = "date" | "datetime";
export type DateTimeFieldProps = {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  confirmLabel: string;
} & WithTest &
  Opt<{
    mode: DateTimeFieldMode;
    min: string;
    placeholder: string;
    clearLabel: string;
    hint: string;
    error: string;
  }>;

const pad2 = (n: number) => String(n).padStart(2, "0");
const formatValue = (d: Date, mode: DateTimeFieldMode) => {
  const day = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  return mode === "date"
    ? day
    : `${day}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};
const parseValue = (value: string | undefined, mode: DateTimeFieldMode) => {
  const d = new Date(mode === "date" ? `${value}T00:00` : (value ?? ""));
  return Number.isNaN(d.getTime()) ? undefined : d;
};
const DATE_FMT: Intl.DateTimeFormatOptions = {
  year: "numeric",
  month: "short",
  day: "numeric",
};
const DISPLAY: Record<DateTimeFieldMode, Intl.DateTimeFormatOptions> = {
  date: DATE_FMT,
  datetime: { ...DATE_FMT, hour: "2-digit", minute: "2-digit" },
};

export function DateTimeField(p: DateTimeFieldProps) {
  const mode = p.mode ?? "datetime";
  const id = useId();
  const date = parseValue(p.value, mode);
  const minimumDate = parseValue(p.min, mode);
  const minProp = minimumDate ? { minimumDate } : {};
  const [iosStart, setIosStart] = useState<Date | null>(null);
  const bg = p.error ? "$dangerSoft" : "$neutralSoft";
  const pick = (_e: unknown, picked: Date) =>
    p.onChangeText(formatValue(picked, mode));
  const pickSheet = (picked: Date) => {
    setIosStart(null);
    pick(null, picked);
  };
  const openAndroid = () =>
    DateTimePickerAndroid.open({
      mode: "date",
      value: date ?? new Date(),
      ...minProp,
      onValueChange: (e, day) =>
        mode === "date"
          ? pick(e, day)
          : DateTimePickerAndroid.open({
              mode: "time",
              value: day,
              onValueChange: pick,
            }),
    });
  return (
    <FieldFrame id={id} label={p.label} hint={p.hint} error={p.error}>
      <Row gap="$xs" onTouchStart={Keyboard.dismiss}>
        {Platform.OS === "ios" && date ? (
          <Row
            flex={1}
            minHeight="$control"
            paddingHorizontal="$md"
            borderRadius="$control"
            backgroundColor={bg}
          >
            <DateTimePicker
              testID={p.testID}
              accessibilityLabel={p.label}
              mode={mode}
              display="compact"
              value={date}
              {...minProp}
              onValueChange={pick}
            />
          </Row>
        ) : (
          <Pressable
            id={id}
            testID={p.testID}
            aria-label={p.label}
            {...fieldStyle}
            flex={1}
            backgroundColor={bg}
            justifyContent="space-between"
            onPress={() =>
              Platform.OS === "ios" ? setIosStart(new Date()) : openAndroid()
            }
          >
            <Text
              numberOfLines={1}
              {...(!date ? { color: "$colorMuted" } : {})}
            >
              {date
                ? date.toLocaleString([], DISPLAY[mode])
                : (p.placeholder ?? "")}
            </Text>
            <Icon
              name={mode === "date" ? "Calendar" : "Clock"}
              color="$colorMuted"
            />
          </Pressable>
        )}
        {!!p.clearLabel && !!date && (
          <CloseBtn
            size="md"
            label={p.clearLabel}
            onPress={() => p.onChangeText("")}
          />
        )}
      </Row>
      {iosStart && (
        <Sheet
          open
          onOpenChange={(open) => !open && setIosStart(null)}
          title={p.label}
        >
          <DateTimePicker
            accessibilityLabel={p.label}
            mode={mode}
            display="inline"
            value={iosStart}
            {...minProp}
            onValueChange={(_e, picked) => pickSheet(picked)}
          />
          <Button onPress={() => pickSheet(iosStart)}>{p.confirmLabel}</Button>
        </Sheet>
      )}
    </FieldFrame>
  );
}
