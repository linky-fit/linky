import type { ReactNode } from "react";
import { StyleSheet } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";

/** Hosts the native gesture handlers of every screen, e.g. a message's hold and swipe. */
export function GestureRoot({ children }: { readonly children: ReactNode }) {
  return (
    <GestureHandlerRootView style={styles.fill}>
      {children}
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
