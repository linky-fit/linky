import { act, Children, isValidElement } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { FlatList } from "react-native";
import { expect, it, vi } from "vitest";
import type { CellProps } from "./list-cell";

const GAP = 10;
const VIEWPORT = 700;
const rowHeight = (key: string) => (key.startsWith("short") ? 40 : 72);
const rows = (kind: string, count: number) =>
  Array.from({ length: count }, (_, index) => `${kind} ${index}`);

// A method's type, as in list-cell: it takes the bare event the list reads.
type ScrollHandler = {
  handle(event: {
    timeStamp: number;
    nativeEvent: {
      contentOffset: { x: number; y: number };
      contentSize: { width: number; height: number };
      layoutMeasurement: { width: number; height: number };
    };
  }): void;
}["handle"];

interface ScrollFrameProps {
  children?: ReactNode;
  onScroll?: ScrollHandler | undefined;
}

// jsdom lays nothing out, so the test places the list's rows and tells the list where they are.
it("keeps the content height wherever the list is scrolled after a new row", () => {
  vi.useFakeTimers();
  const root = createRoot(document.createElement("div"));
  const layouts = new Map<string, CellProps["onLayout"]>();
  let frame: ScrollFrameProps = {};

  function ScrollFrame(props: ScrollFrameProps) {
    frame = props;
    return props.children;
  }
  function Cell({ cellKey, onLayout }: CellProps & { cellKey: string }) {
    layouts.set(cellKey, onLayout);
    return null;
  }

  const show = (data: string[]) =>
    act(() =>
      root.render(
        <FlatList
          data={data}
          keyExtractor={(key) => key}
          renderItem={() => null}
          CellRendererComponent={Cell}
          renderScrollComponent={(props) => <ScrollFrame {...props} />}
          contentContainerStyle={{ gap: GAP }}
          maxToRenderPerBatch={data.length}
          windowSize={7}
        />,
      ),
    );

  const layOut = () => {
    let y = 0;
    act(() => {
      for (const child of Children.toArray(frame.children)) {
        if (
          !isValidElement<{ cellKey?: string; style?: { height: number } }>(
            child,
          )
        )
          continue;
        const { cellKey, style } = child.props;
        const height = cellKey ? rowHeight(cellKey) : (style?.height ?? 0);
        if (cellKey)
          layouts.get(cellKey)?.({
            nativeEvent: { layout: { x: 0, y, width: 300, height } },
          });
        y += height + GAP;
      }
      vi.advanceTimersByTime(100);
    });
    return y - GAP;
  };

  const contentHeightAt = (offset: number) => {
    const contentHeight = layOut();
    act(() =>
      frame.onScroll?.({
        timeStamp: Date.now(),
        nativeEvent: {
          contentOffset: { x: 0, y: offset },
          contentSize: { width: 300, height: contentHeight },
          layoutMeasurement: { width: 300, height: VIEWPORT },
        },
      }),
    );
    // Mounts the rows around the offset, then places them.
    layOut();
    return layOut();
  };

  const data = [...rows("short", 12), ...rows("long", 48)];
  const offsets = Array.from({ length: 8 }, (_, index) => index * 500);
  show(data);
  offsets.forEach(contentHeightAt);
  show(["short new", ...data]);

  // From the end: the list leaves no room for a last row it has not placed yet.
  const heights = [...offsets].reverse().map(contentHeightAt);
  expect([...new Set(heights)]).toEqual([13 * 40 + 48 * 72 + 60 * GAP]);
  act(() => root.unmount());
});
