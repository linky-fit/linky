import { act, useSyncExternalStore } from "react";
import { View } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "../test/render";
import { VirtualList } from "./lists";

const ROW = 100;
const VIEWPORT = 240;
const heights = new Map<string, number>();

/** A browser layout reduced to one column: each element sits below its earlier siblings and is as tall as its rows. */
const heightOf = (element: Element): number => {
  const testId = element.getAttribute("data-testid") ?? "";
  if (testId === "list") return VIEWPORT;
  if (testId.startsWith("row-")) return heights.get(testId.slice(4)) ?? ROW;
  return [...element.children].reduce((sum, child) => sum + heightOf(child), 0);
};
const topOf = (element: Element): number => {
  let top = element.parentElement ? topOf(element.parentElement) : 0;
  for (let sibling = element.previousElementSibling; sibling; ) {
    top += heightOf(sibling);
    sibling = sibling.previousElementSibling;
  }
  return top;
};

/** Reports an element as browsers do: once observed, then only when its size changes. */
class FakeResizeObserver implements ResizeObserver {
  static readonly active = new Set<FakeResizeObserver>();
  private readonly sizes = new Map<Element, number | undefined>();
  private readonly callback: ResizeObserverCallback;
  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    FakeResizeObserver.active.add(this);
  }
  observe(target: Element) {
    this.sizes.set(target, undefined);
  }
  unobserve(target: Element) {
    this.sizes.delete(target);
  }
  disconnect() {
    this.sizes.clear();
    FakeResizeObserver.active.delete(this);
  }
  deliver() {
    const entries: ResizeObserverEntry[] = [];
    for (const [target, size] of this.sizes) {
      if (heightOf(target) === size) continue;
      this.sizes.set(target, heightOf(target));
      entries.push({
        target,
        contentRect: target.getBoundingClientRect(),
        borderBoxSize: [],
        contentBoxSize: [],
        devicePixelContentBoxSize: [],
      });
    }
    if (entries.length > 0) this.callback(entries, this);
  }
}
vi.stubGlobal("ResizeObserver", FakeResizeObserver);

/** Lets the browser lay out: resize observers fire and the measurements they start land. */
const layOut = async () => {
  for (let round = 0; round < 3; round++)
    await act(async () => {
      for (const observer of [...FakeResizeObserver.active]) observer.deliver();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
};

beforeEach(() => {
  heights.clear();
  vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(
    function (this: HTMLElement) {
      return topOf(this);
    },
  );
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(
    function (this: HTMLElement) {
      return heightOf(this);
    },
  );
});
afterEach(() => {
  vi.restoreAllMocks();
});

const renderChat = async (data: ReadonlyArray<string>) => {
  const reported: Array<ReadonlyArray<string>> = [];
  let rows = data;
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  const Chat = () => (
    <VirtualList
      testID="list"
      inverted
      data={useSyncExternalStore(subscribe, () => rows)}
      keyOf={String}
      renderItem={(key) => <View testID={`row-${key}`} />}
      onViewableKeysChange={(keys) => reported.push(keys)}
    />
  );
  await render(<Chat />);
  await layOut();
  return {
    lastReported: () => [...(reported.at(-1) ?? [])].sort(),
    show: async (next: ReadonlyArray<string>) => {
      rows = next;
      await act(async () => listeners.forEach((listener) => listener()));
      await layOut();
    },
  };
};

describe("the rows a VirtualList reports on screen on the web", () => {
  it("follow the rows a newer row pushed away", async () => {
    const chat = await renderChat(["2", "1", "0"]);
    expect(chat.lastReported()).toEqual(["1", "2"]);

    await chat.show(["3", "2", "1", "0"]);

    expect(chat.lastReported()).toEqual(["2", "3"]);
  });

  it("follow the rows a newer row pushed away as it grew", async () => {
    const chat = await renderChat(["2", "1", "0"]);

    heights.set("2", 2 * ROW);
    await layOut();

    expect(chat.lastReported()).toEqual(["2"]);
  });
});
