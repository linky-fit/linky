import { IconButton } from "./controls";
import { TextField } from "./fields";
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
          <IconButton
            size="sm"
            icon="X"
            accessibilityLabel={clearLabel}
            onPress={() => props.onChangeText("")}
          />
        ) : undefined
      }
      {...props}
    />
  );
}
