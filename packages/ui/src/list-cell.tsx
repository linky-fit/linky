import type { ComponentProps, ReactElement } from "react";
import type { FlatListProps, LayoutRectangle } from "react-native";

// A method's type, so FlatList's handler, typed for a whole layout event, takes the bare one react-native-web's own layout events are.
type LayoutHandler = {
  handle(event: { nativeEvent: { layout: LayoutRectangle } }): void;
}["handle"];

export interface CellProps extends Pick<
  ComponentProps<NonNullable<FlatListProps<unknown>["CellRendererComponent"]>>,
  "style" | "onFocusCapture" | "children"
> {
  onLayout?: LayoutHandler | undefined;
}

/** The cell a `VirtualList` that reports its rows on screen renders each row in; native keeps React Native's own. */
export const MeasuredCell: ((props: CellProps) => ReactElement) | undefined =
  undefined;
