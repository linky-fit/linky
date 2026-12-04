import type { EvoluError } from "@linky-fit/linky-core/state/session/evoluSettings";
import { isRecord } from "@linky-fit/linky-core/utils/unknown";

// Another tab, such as one still on the Evolu 7 build, holds the database or the shared worker.
export const OTHER_TAB_ERRORS = new Set([
  "DatabaseHeldError",
  "OtherBuildRunningError",
]);

/** The Evolu error a failed boot carries, also as the cause of the error Evolu threw. */
export const evoluBootError = (error: unknown): EvoluError | null => {
  for (
    let current: unknown = error;
    isRecord(current);
    current = current.cause ?? current.error
  )
    if (isEvoluError(current)) return current;
  return null;
};

const isEvoluError = (value: unknown): value is EvoluError =>
  isRecord(value) &&
  typeof value.type === "string" &&
  [
    "DatabaseHeldError",
    "OtherBuildRunningError",
    "UnsupportedDbVersionError",
  ].includes(value.type);
