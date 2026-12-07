import { useEffect, useState } from "react";
import { KeyboardEvents } from "react-native-keyboard-controller";

/** Whether the on-screen keyboard is opening or closing right now. */
export const useKeyboardMoving = (): boolean => {
  const [moving, setMoving] = useState(false);
  useEffect(() => {
    const subscriptions = [
      KeyboardEvents.addListener("keyboardWillShow", () => setMoving(true)),
      KeyboardEvents.addListener("keyboardWillHide", () => setMoving(true)),
      KeyboardEvents.addListener("keyboardDidShow", () => setMoving(false)),
      KeyboardEvents.addListener("keyboardDidHide", () => setMoving(false)),
    ];
    return () => subscriptions.forEach((subscription) => subscription.remove());
  }, []);
  return moving;
};
