import { act } from "react";
import type { FlatListProps, LayoutRectangle } from "react-native";
import { describe, expect, it, vi } from "vitest";
import { render } from "../test/render";
import { VirtualList } from "./lists";

// A method's type, so the list's handler, typed for a whole layout event, takes the bare one this test sends.
type LayoutHandler = {
  handle(event: { nativeEvent: { layout: LayoutRectangle } }): void;
}["handle"];

/** The props the mounted list last rendered its FlatList with. */
const list = vi.hoisted(
  (): {
    props: FlatListProps<number> | null;
    onLayout?: LayoutHandler | undefined;
  } => ({
    props: null,
  }),
);

vi.mock("react-native", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-native")>();
  const FakeFlatList = (props: FlatListProps<number>) => {
    list.props = props;
    list.onLayout = props.onLayout;
    return null;
  };
  return { ...actual, FlatList: FakeFlatList };
});

const layout = (height: number) =>
  act(() =>
    list.onLayout?.({
      nativeEvent: { layout: { x: 0, y: 0, width: 390, height } },
    }),
  );
const rowsHeight = (height: number) =>
  act(() => list.props?.onContentSizeChange?.(390, height));

describe("the place a VirtualList keeps", () => {
  it("is kept on an inverted list only while its rows are taller than the list", async () => {
    await render(
      <VirtualList
        inverted
        data={[0, 1]}
        keyOf={String}
        renderItem={() => null}
      />,
    );
    await layout(600);

    await rowsHeight(400);
    expect(list.props?.maintainVisibleContentPosition).toBeUndefined();

    await rowsHeight(700);
    expect(list.props?.maintainVisibleContentPosition).toEqual({
      minIndexForVisible: 0,
      autoscrollToTopThreshold: 80,
    });

    await layout(800);
    expect(list.props?.maintainVisibleContentPosition).toBeUndefined();
  });

  it("is never kept on a list that is not inverted", async () => {
    await render(
      <VirtualList data={[0, 1]} keyOf={String} renderItem={() => null} />,
    );

    expect(list.props?.onContentSizeChange).toBeUndefined();
    expect(list.props?.maintainVisibleContentPosition).toBeUndefined();
  });
});
