import { keep, keepRead } from "../platform";
const MAX_VISIBLE_TOASTS = 2;
const TOAST_DURATION_MS = 2500;
const ACTION_TOAST_DURATION_MS = 6000;
interface ToastAction {
  label: string;
  onClick: () => void;
}
export interface PushToastOptions {
  onClick?: () => void;
  actions?: ReadonlyArray<ToastAction>;
}
export interface Toast extends PushToastOptions {
  id: string;
  message: string;
}
export type PushToast = (message: string, options?: PushToastOptions) => void;
export const toastsAtom = keep<ReadonlyArray<Toast>>([]);
export const toastCommandsAtom = keepRead((get) => {
  const { registry } = get;
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const clearTimer = (id: string) => {
    const timer = timers.get(id);
    if (timer === undefined) return;
    clearTimeout(timer);
    timers.delete(id);
  };
  const remove = (id: string) =>
    registry.update(toastsAtom, (list) => list.filter((t) => t.id !== id));
  get.addFinalizer(() => {
    timers.forEach((t) => clearTimeout(t));
    timers.clear();
  });
  return {
    dismissToast: (id: string) => {
      remove(id);
      clearTimer(id);
    },
    pushToast: (message: string, options?: PushToastOptions) => {
      const text = message.trim();
      if (!text) return;
      const id = `${Date.now()}_${Math.random().toString(16).slice(2)}`;
      const next = [
        ...registry.get(toastsAtom),
        {
          id,
          message: text,
          ...(options?.onClick ? { onClick: options.onClick } : {}),
          ...(options?.actions ? { actions: options.actions } : {}),
        },
      ];
      for (const dropped of next.slice(0, -MAX_VISIBLE_TOASTS))
        clearTimer(dropped.id);
      registry.set(toastsAtom, next.slice(-MAX_VISIBLE_TOASTS));
      timers.set(
        id,
        setTimeout(
          () => {
            remove(id);
            timers.delete(id);
          },
          options?.actions ? ACTION_TOAST_DURATION_MS : TOAST_DURATION_MS,
        ),
      );
    },
  };
});
