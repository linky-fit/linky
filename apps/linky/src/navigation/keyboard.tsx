import type { ComponentProps, ReactNode } from "react";
import { ScrollView, View } from "react-native";
import type { SharedValue } from "react-native-reanimated";
export const KeyboardRoot = ({ children }: { readonly children: ReactNode }) =>
  children;
export const KeyboardAvoiding = ({
  children,
}: {
  readonly children: ReactNode;
}) => children;
export const ChatColumn = ({
  list,
  composer,
}: {
  readonly list: ReactNode;
  readonly composer: ReactNode;
}) => (
  <>
    {list}
    <View>{composer}</View>
  </>
);
export type ChatScrollViewProps = ComponentProps<typeof ScrollView> & {
  readonly onContentInsetTopChange?: ((top: number) => void) | undefined;
  readonly freeze?: SharedValue<boolean> | undefined;
};
export function ChatScrollView(props: ChatScrollViewProps) {
  const p = { ...props };
  delete p.onContentInsetTopChange;
  delete p.freeze;
  return <ScrollView {...p} />;
}
