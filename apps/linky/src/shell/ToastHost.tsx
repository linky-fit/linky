import { useAtomValue } from "@linky-fit/linkstr-react";
import { useStatusToasts } from "@linky-fit/linky-core/react/useStatusToasts";
import {
  toastCommandsAtom,
  toastsAtom,
} from "@linky-fit/linky-core/state/shell/toasts";
import { Toast, ToastStack } from "@linky-fit/ui";

/** The toasts core state holds, with the statuses screens report turned into toasts. */
export function ToastHost() {
  useStatusToasts();
  const toasts = useAtomValue(toastsAtom);
  const { dismissToast } = useAtomValue(toastCommandsAtom);
  if (toasts.length === 0) return null;
  const pressed = (id: string, run: () => void) => () => {
    dismissToast(id);
    run();
  };
  return (
    <ToastStack>
      {toasts.map(({ actions, id, message, onClick }) =>
        actions ? (
          <Toast
            key={id}
            title={message}
            actions={actions.map((action) => ({
              label: action.label,
              onPress: pressed(id, action.onClick),
            }))}
          />
        ) : onClick ? (
          <Toast key={id} title={message} onPress={pressed(id, onClick)} />
        ) : (
          <Toast key={id} title={message} onDismiss={() => dismissToast(id)} />
        ),
      )}
    </ToastStack>
  );
}
