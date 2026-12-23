import { Cause, Predicate } from "effect";
import { getUnknownErrorMessage } from "../utils/unknown";

/** Names a failed publish for the log, without its relays: a relay URL can carry an access token. */
export const publishFailureName = (cause: Cause.Cause<unknown>): string => {
  const error = Cause.squash(cause);
  return Predicate.hasProperty(error, "_tag")
    ? String(error._tag)
    : getUnknownErrorMessage(error, "unknown");
};
