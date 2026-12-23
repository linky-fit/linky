import { reportAppLog } from "../inspector/appLog";
import type { InspectorRow } from "../inspector/inspector";
import type { I18nKey } from "../i18n/index";
import { localizedErrorKey } from "../utils/localizedError";
import { getUnknownErrorMessage } from "../utils/unknown";

/** Logs why a chat action failed and returns the copy that tells the user: the error's own, or `fallback`. */
export const reportChatFailure = (
  action: "send" | "edit" | "delete" | "reaction",
  error: unknown,
  fallback: I18nKey,
  links: InspectorRow["links"] = {},
): I18nKey => {
  const key = localizedErrorKey(error, fallback);
  reportAppLog({
    tag: "messages.actionFailed",
    summary: `Chat ${action} failed: ${key}`,
    links,
    payload: { action, shown: key, reason: getUnknownErrorMessage(error, key) },
  });
  return key;
};
