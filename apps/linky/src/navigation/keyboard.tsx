import type { ComponentProps, ReactNode } from "react";
import { ScrollView, View } from "react-native";
import type { SharedValue } from "react-native-reanimated";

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

/** The list above the composer, in flow. */
export function ChatColumn({
  list,
  composer,
}: {
  readonly list: ReactNode;
  readonly composer: ReactNode;
}) {
  return (
    <>
      {list}
      <View>{composer}</View>
    </>
  );
}

export type ChatScrollViewProps = ComponentProps<typeof ScrollView> & {
  /** Android-only: tracks KeyboardChatScrollView's synthetic top content inset (dp). */
  readonly onContentInsetTopChange?: ((top: number) => void) | undefined;
  /** Native-only: holds the list still against the keyboard while true. */
  readonly freeze?: SharedValue<boolean> | undefined;
};

export function ChatScrollView(props: ChatScrollViewProps) {
  const scrollProps = { ...props };
  delete scrollProps.onContentInsetTopChange;
  delete scrollProps.freeze;
  return <ScrollView {...scrollProps} />;
}
