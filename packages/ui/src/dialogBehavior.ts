import { useEffect } from "react";
import { BackHandler, Keyboard } from "react-native";
import type { GetProps, Dialog } from "tamagui";

export type DialogBehaviorHook = (
  open: boolean,
  onOpenChange: (open: boolean) => void,
) => Pick<
  GetProps<typeof Dialog.Content>,
  "tabIndex" | "onOpenAutoFocus" | "onCloseAutoFocus"
>;

export const useDialogBehavior: DialogBehaviorHook = (open, onOpenChange) => {
  // iOS keeps the keyboard above every view of the app, so it would cover the dialog.
  useEffect(() => {
    if (open) Keyboard.dismiss();
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const subscription = BackHandler.addEventListener(
      "hardwareBackPress",
      () => {
        onOpenChange(false);
        return true;
      },
    );
    return () => subscription.remove();
  }, [open, onOpenChange]);
  return {};
};
