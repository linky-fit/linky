export type DateTimeFieldMode = "date" | "datetime";

const pad = (value: number) => String(value).padStart(2, "0");

/** A picked date as the field's value: `YYYY-MM-DD`, with `THH:MM` in datetime mode. */
export const dateTimeFieldValue = (date: Date, mode: DateTimeFieldMode) => {
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  return mode === "date"
    ? day
    : `${day}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

/** The local date and time a field value names; undefined for an invalid one. */
export const dateTimeFieldDate = (
  value: string | undefined,
  mode: DateTimeFieldMode,
): Date | undefined => {
  // ECMAScript reads a date alone as UTC but a date-time without an offset as local time.
  const date = new Date(mode === "date" ? `${value}T00:00` : (value ?? ""));
  return Number.isNaN(date.getTime()) ? undefined : date;
};
