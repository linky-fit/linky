import type { ComponentProps, ReactNode } from "react";
import { ScrollView, View } from "react-native";

// The browser resizes the page for its keyboard, so the web keeps the layout as it is.

export function KeyboardRoot({ children }: { readonly children: ReactNode }) {
  return children;
}

export function KeyboardAvoiding({
  children,
}: {
  readonly children: ReactNode;
}) {
  return children;
}

export function KeyboardSticky({ children }: { readonly children: ReactNode }) {
  return <View>{children}</View>;
}

export function ChatScrollView(props: ComponentProps<typeof ScrollView>) {
  return <ScrollView {...props} />;
}
