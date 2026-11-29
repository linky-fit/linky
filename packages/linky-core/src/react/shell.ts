import { useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import { statusAtom } from "../state/shell/status";
import { toastCommandsAtom } from "../state/shell/toasts";

export { useTranslation } from "./useTranslation";

/** Reports a status line, shown as a toast. */
export const useSetStatus = () => useAtomSet(statusAtom);

export const usePushToast = () => useAtomValue(toastCommandsAtom).pushToast;
