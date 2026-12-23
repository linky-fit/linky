import type { I18nKey } from "../i18n/index";
import { getUnknownErrorMessage } from "./unknown";

/** A failure with the copy that explains it to the user; `message` keeps the raw detail for the log. */
export class LocalizedError extends Error {
  override readonly name = "LocalizedError";

  readonly key: I18nKey;

  constructor(key: I18nKey, cause?: unknown) {
    super(getUnknownErrorMessage(cause, key));
    this.key = key;
  }
}

/** The copy to show for a failure: its own, or `fallback` for one that brings none. */
export const localizedErrorKey = (
  error: unknown,
  fallback: I18nKey,
): I18nKey => (error instanceof LocalizedError ? error.key : fallback);
