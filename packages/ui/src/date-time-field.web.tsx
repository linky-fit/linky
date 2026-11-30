import { IconButton } from "./controls";
import { TextField } from "./fields";
import type { DateTimeFieldProps } from "./date-time-field";

export function DateTimeField({
  label,
  mode = "datetime",
  value,
  onChangeText,
  min,
  placeholder,
  clearLabel,
  hint,
  error,
  testID,
}: DateTimeFieldProps) {
  return (
    <TextField
      type={mode === "date" ? "date" : "datetime-local"}
      trailing={
        clearLabel && value ? (
          <IconButton
            size="sm"
            icon="X"
            accessibilityLabel={clearLabel}
            onPress={() => onChangeText("")}
          />
        ) : undefined
      }
      label={label}
      value={value}
      onChangeText={onChangeText}
      min={min}
      placeholder={placeholder}
      hint={hint}
      error={error}
      testID={testID}
    />
  );
}
