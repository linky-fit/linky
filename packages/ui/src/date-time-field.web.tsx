import { CloseBtn, TextField } from "./components";
import type { DateTimeFieldProps } from "./date-time-field";

export function DateTimeField({
  mode = "datetime",
  clearLabel,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- iOS-only prop
  confirmLabel,
  ...props
}: DateTimeFieldProps) {
  return (
    <TextField
      type={mode === "date" ? "date" : "datetime-local"}
      trailing={
        clearLabel && props.value ? (
          <CloseBtn label={clearLabel} onPress={() => props.onChangeText("")} />
        ) : undefined
      }
      {...props}
    />
  );
}
