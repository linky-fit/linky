import type { ComponentProps, ReactNode } from "react";
import { ScrollView, View } from "react-native";
import type { SharedValue } from "react-native-reanimated";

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
  readonly onContentInsetTopChange?: ((top: number) => void) | undefined;
  readonly freeze?: SharedValue<boolean> | undefined;
};

export function ChatScrollView(props: ChatScrollViewProps) {
  const scrollProps = { ...props };
  delete scrollProps.onContentInsetTopChange;
  delete scrollProps.freeze;
  return <ScrollView {...scrollProps} />;
}
