import ViewabilityHelper from "react-native-web/dist/vendor/react-native/ViewabilityHelper";
import type { FlatListProps } from "react-native";
import { describe, expect, it, vi } from "vitest";
import { render } from "../test/render";
import { VirtualList } from "./lists";

type Frame = { readonly offset: number; readonly length: number };
type ScrollTo = (
  frames: ReadonlyArray<Frame>,
  offset: number,
  viewport: number,
) => void;

/** Scrolls the mounted list: reports what is on screen for these row frames, as FlatList's viewability does. */
const scroll = vi.hoisted((): { to: ScrollTo } => ({ to: () => {} }));

vi.mock("react-native", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-native")>();
  const FakeFlatList = ({
    data,
    keyExtractor,
    viewabilityConfigCallbackPairs,
  }: FlatListProps<number>) => {
    const items = Array.from(data ?? []);
    scroll.to = (frames, offset, viewport) => {
      for (const {
        viewabilityConfig,
        onViewableItemsChanged,
      } of viewabilityConfigCallbackPairs ?? []) {
        const onScreen = new ViewabilityHelper(
          viewabilityConfig,
        ).computeViewableItems(
          { data: items, getItemCount: () => items.length },
          offset,
          viewport,
          (index: number) => frames[index],
        );
        onViewableItemsChanged?.({
          changed: [],
          viewableItems: onScreen.map((index: number) => ({
            index,
            isViewable: true,
            item: items[index],
            key: keyExtractor?.(items[index] ?? 0, index) ?? "",
          })),
        });
      }
    };
    return null;
  };
  return { ...actual, FlatList: FakeFlatList };
});

const VIEWPORT = 600;

describe("the rows a VirtualList reports on screen", () => {
  it("include a row taller than twice the screen while it covers the screen", async () => {
    const reported: Array<ReadonlyArray<string>> = [];
    await render(
      <VirtualList
        data={[0, 1, 2]}
        keyOf={String}
        renderItem={() => null}
        onViewableKeysChange={(keys) => reported.push(keys)}
      />,
    );

    scroll.to(
      [
        { offset: 0, length: 100 },
        { offset: 100, length: 3 * VIEWPORT },
        { offset: 100 + 3 * VIEWPORT, length: 100 },
      ],
      100 + VIEWPORT,
      VIEWPORT,
    );

    expect(reported.at(-1)).toEqual(["1"]);
  });

  it("leave out a row less than half on screen that covers less than half of it", async () => {
    const reported: Array<ReadonlyArray<string>> = [];
    await render(
      <VirtualList
        data={[0, 1]}
        keyOf={String}
        renderItem={() => null}
        onViewableKeysChange={(keys) => reported.push(keys)}
      />,
    );

    scroll.to(
      [
        { offset: 0, length: VIEWPORT },
        { offset: VIEWPORT, length: VIEWPORT },
      ],
      VIEWPORT / 4,
      VIEWPORT,
    );

    expect(reported.at(-1)).toEqual(["0"]);
  });
});
