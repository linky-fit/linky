import { describe, expect, it } from "vitest";
import { render } from "../test/render";
import { ListRow, VirtualList, type VirtualListHandle } from "./lists";

describe("ListRow", () => {
  it("uses valid button ARIA instead of aria-selected", async () => {
    const container = await render(
      <>
        <ListRow title="Choice" selected onPress={() => {}} />
        <ListRow title="Other" selected={false} onPress={() => {}} />
        <ListRow title="Active nav" active onPress={() => {}} />
        <ListRow title="Plain link" onPress={() => {}} />
        <ListRow title="Static" value="100 sat" />
      </>,
    );
    const buttons = Array.from(container.querySelectorAll("button"));
    for (const button of buttons) {
      expect(button.hasAttribute("aria-selected")).toBe(false);
    }
    expect(buttons[0]?.getAttribute("aria-pressed")).toBe("true");
    expect(buttons[1]?.getAttribute("aria-pressed")).toBe("false");
    expect(buttons[2]?.getAttribute("aria-current")).toBe("true");
    expect(buttons[2]?.hasAttribute("aria-pressed")).toBe(false);
    expect(buttons[3]?.hasAttribute("aria-pressed")).toBe(false);
    expect(buttons[3]?.hasAttribute("aria-current")).toBe(false);
  });

  it("exposes current values on pressable rows without hiding them behind a repeated title label", async () => {
    const container = await render(
      <>
        <ListRow title="Language" value="English" onPress={() => {}} />
        <ListRow title="Balance" value="100 sat" />
      </>,
    );
    const button = container.querySelector("button");
    expect(button?.textContent).toBe("LanguageEnglish");
    expect(button?.querySelector('[aria-label="Language"]')).toBeNull();
    expect(container.querySelector('[aria-label="Balance"]')?.textContent).toBe(
      "100 sat",
    );
  });
});

describe("VirtualList", () => {
  it("renders its header and the first rows of a long list, not all of them", async () => {
    const container = await render(
      <div style={{ height: 400, display: "flex" }}>
        <VirtualList
          data={Array.from({ length: 2000 }, (_, index) => index)}
          keyOf={String}
          header={<ListRow title="Header" />}
          renderItem={(index) => (
            <ListRow title={`Row ${index}`} onPress={() => {}} />
          )}
        />
      </div>,
    );
    expect(container.textContent).toContain("Header");
    expect(container.textContent).toContain("Row 0");
    expect(container.textContent).not.toContain("Row 1999");
  });

  it("shows its empty state without rows", async () => {
    const container = await render(
      <VirtualList
        data={[]}
        keyOf={String}
        empty={<ListRow title="Nothing yet" />}
        renderItem={() => null}
      />,
    );
    expect(container.textContent).toContain("Nothing yet");
  });

  it("renders a conversation from its first row when inverted, and scrolls to it through the handle", async () => {
    const handle: { current: VirtualListHandle | null } = { current: null };
    const container = await render(
      <div style={{ height: 400, display: "flex" }}>
        <VirtualList
          ref={handle}
          inverted
          data={Array.from({ length: 3000 }, (_, index) => index)}
          keyOf={String}
          renderItem={(index) => <ListRow title={`Message ${index}`} />}
        />
      </div>,
    );
    expect(container.textContent).toContain("Message 0");
    expect(container.textContent).not.toContain("Message 2999");
    expect(() => handle.current?.scrollToStart()).not.toThrow();
    expect(() => handle.current?.scrollToKey("1")).not.toThrow();
  });
});
