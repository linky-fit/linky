import type { ComponentProps, ReactNode } from "react";
import { Platform, ScrollView, StyleSheet } from "react-native";
import {
  KeyboardAvoidingView,
  KeyboardChatScrollView,
  KeyboardProvider,
  KeyboardStickyView,
} from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

/** Tracks the on-screen keyboard frame by frame for everything below it. */
export function KeyboardRoot({ children }: { readonly children: ReactNode }) {
  return <KeyboardProvider>{children}</KeyboardProvider>;
}

/** Pads its bottom by the part of the keyboard that covers it, moving with the keyboard. */
export function KeyboardAvoiding({
  children,
}: {
  readonly children: ReactNode;
}) {
  return (
    <KeyboardAvoidingView behavior="padding" style={styles.fill}>
      {children}
    </KeyboardAvoidingView>
  );
}

/** Rides on top of the keyboard, which takes over the bottom safe area it sits above. */
export function KeyboardSticky({ children }: { readonly children: ReactNode }) {
  const { bottom } = useSafeAreaInsets();
  return (
    <KeyboardStickyView offset={{ opened: bottom }}>
      {children}
    </KeyboardStickyView>
  );
}

/** An inverted conversation's scroll view: its newest messages lift with a `KeyboardSticky` composer, and a drag down pulls the keyboard away. */
export function ChatScrollView(props: ComponentProps<typeof ScrollView>) {
  const { bottom } = useSafeAreaInsets();
  return (
    <KeyboardChatScrollView
      {...props}
      inverted
      offset={bottom}
      keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
    />
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
