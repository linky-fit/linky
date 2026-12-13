import type { ComponentProps, ReactElement } from "react";
import type { FlatListProps, LayoutRectangle } from "react-native";

type LayoutHandler = {
  handle(event: { nativeEvent: { layout: LayoutRectangle } }): void;
}["handle"];

export type CellProps = Pick<
  ComponentProps<NonNullable<FlatListProps<unknown>["CellRendererComponent"]>>,
  "style" | "onFocusCapture" | "children"
> & { onLayout?: LayoutHandler | undefined };

export const MeasuredCell: ((props: CellProps) => ReactElement) | undefined =
  undefined;
