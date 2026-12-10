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

export type ChatScrollViewProps = ComponentProps<typeof ScrollView> & {
  /** Android-only: tracks KeyboardChatScrollView's synthetic top content inset (dp). */
  readonly onContentInsetTopChange?: ((top: number) => void) | undefined;
  /** iOS-only: locks UIScrollView panning while a row's swipe-to-reply owns the touch. */
  readonly swipeActive?: boolean | undefined;
};

export function ChatScrollView(props: ChatScrollViewProps) {
  const scrollProps = { ...props };
  delete scrollProps.onContentInsetTopChange;
  delete scrollProps.swipeActive;
  return <ScrollView {...scrollProps} />;
}
