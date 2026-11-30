import { TextField } from "./fields";
import type { DateTimeFieldProps } from "./date-time-field";

export function DateTimeField(props: DateTimeFieldProps) {
  return <TextField type="datetime-local" {...props} />;
}
