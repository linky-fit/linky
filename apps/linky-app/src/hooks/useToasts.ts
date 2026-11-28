import { useAtomValue } from "@linky-fit/linkstr-react";
import {
  toastCommandsAtom,
  toastsAtom,
} from "@linky-fit/linky-core/state/shell/toasts";

export type {
  PushToastOptions,
  Toast,
  ToastAction,
} from "@linky-fit/linky-core/state/shell/toasts";

/** The toasts on screen and the commands that show and dismiss them. */
export const useToasts = () => {
  const { dismissToast, pushToast } = useAtomValue(toastCommandsAtom);
  const toasts = useAtomValue(toastsAtom);
  return { dismissToast, toasts, pushToast };
};
