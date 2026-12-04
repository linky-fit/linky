import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { render } from "../test/render";
import { Button, IconButton, OptionTile, Pressable } from "./controls";
import { Form, SubmitButton } from "./form";
import { Icon } from "./icons";

describe("disabled press targets", () => {
  it.each([
    [
      "Button",
      (onPress: () => void) => (
        <Button disabled onPress={onPress}>
          Pay
        </Button>
      ),
    ],
    [
      "IconButton",
      (onPress: () => void) => (
        <IconButton
          disabled
          icon="X"
          accessibilityLabel="Close"
          onPress={onPress}
        />
      ),
    ],
    [
      "Pressable",
      (onPress: () => void) => <Pressable disabled onPress={onPress} />,
    ],
  ])(
    "%s is a natively disabled button that ignores presses",
    async (_name, element) => {
      const onPress = vi.fn();
      const button = (await render(element(onPress))).querySelector("button");
      expect(button?.disabled).toBe(true);
      await act(async () => button?.click());
      expect(onPress).not.toHaveBeenCalled();
    },
  );

  it("does not submit its form", async () => {
    const onSubmit = vi.fn();
    const container = await render(
      <Form onSubmit={onSubmit}>
        <SubmitButton disabled>Save</SubmitButton>
      </Form>,
    );
    const button = container.querySelector("button");
    expect(button?.type).toBe("submit");
    await act(async () => button?.click());
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("explains itself on a press when it has onDisabledPress", async () => {
    const onPress = vi.fn();
    const onDisabledPress = vi.fn();
    const container = await render(
      <Button disabled onPress={onPress} onDisabledPress={onDisabledPress}>
        Add
      </Button>,
    );
    const button = container.querySelector("button");
    const layer = container.querySelector<HTMLElement>('[aria-hidden="true"]');
    expect(button?.disabled).toBe(true);
    expect(button?.getAttribute("aria-disabled")).toBe("true");
    expect(layer?.tagName).toBe("DIV");
    expect(layer?.hasAttribute("tabindex")).toBe(false);
    await act(async () => layer?.click());
    expect(onDisabledPress).toHaveBeenCalledOnce();
    expect(onPress).not.toHaveBeenCalled();
  });

  it("is natively disabled while loading even with onDisabledPress", async () => {
    const onDisabledPress = vi.fn();
    const container = await render(
      <Button disabled loading onDisabledPress={onDisabledPress}>
        Add
      </Button>,
    );
    const button = container.querySelector("button");
    expect(button?.disabled).toBe(true);
    expect(container.querySelector('[aria-hidden="true"]')).toBeNull();
    await act(async () => button?.click());
    expect(onDisabledPress).not.toHaveBeenCalled();
  });

  it("stays enabled without the prop", async () => {
    const onPress = vi.fn();
    const button = (
      await render(<Button onPress={onPress}>Pay</Button>)
    ).querySelector("button");
    expect(button?.disabled).toBe(false);
    await act(async () => button?.click());
    expect(onPress).toHaveBeenCalledOnce();
  });
});

describe("tooltip", () => {
  it("is the title of a disabled button on the web", async () => {
    const container = await render(
      <Button disabled tooltip="Not enough funds">
        Pay
      </Button>,
    );
    expect(container.querySelector("button")?.title).toBe("Not enough funds");
  });

  it("names an icon by its tooltip on the web", async () => {
    const container = await render(
      <Icon name="Bitcoin" tooltip="Holds a reserved address" />,
    );
    const icon = container.querySelector('[role="img"]');
    expect(icon?.getAttribute("title")).toBe("Holds a reserved address");
    expect(icon?.getAttribute("aria-label")).toBe("Holds a reserved address");
  });
});

describe("IconButton indicator", () => {
  it("adds a hidden dot and leaves the button's name to its label", async () => {
    const hiddenParts = async (indicator?: "warning") => {
      const button = (
        await render(
          <IconButton
            icon="Bitcoin"
            indicator={indicator}
            accessibilityLabel="Pending on-chain transaction"
          />,
        )
      ).querySelector("button");
      expect(button?.getAttribute("aria-label")).toBe(
        "Pending on-chain transaction",
      );
      return button?.querySelectorAll('[aria-hidden="true"]').length ?? 0;
    };
    expect((await hiddenParts("warning")) - (await hiddenParts())).toBe(1);
  });
});

describe("IconButton touch area", () => {
  it("lets a small button take presses from the touch area around it", async () => {
    const onPress = vi.fn();
    const button = (
      await render(
        <IconButton
          icon="Send"
          size="sm"
          fullTouchTarget
          accessibilityLabel="Send"
          onPress={onPress}
        />,
      )
    ).querySelector("button");
    const touchArea = button?.querySelector(":scope > div[aria-hidden]");
    expect(touchArea).not.toBeNull();
    await act(async () => {
      touchArea?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onPress).toHaveBeenCalledOnce();
  });

  it.each([
    ["a small button that did not ask for it", "sm", false],
    ["a button that already fills it", "md", true],
  ] as const)(
    "adds no touch area to %s",
    async (_case, size, fullTouchTarget) => {
      const button = (
        await render(
          <IconButton
            icon="Send"
            size={size}
            fullTouchTarget={fullTouchTarget}
            accessibilityLabel="Send"
          />,
        )
      ).querySelector("button");
      expect(button?.querySelector(":scope > div[aria-hidden]")).toBeNull();
    },
  );
});

describe("OptionTile", () => {
  it("is a plain button unless it is a toggle", async () => {
    const action = (await render(<OptionTile label="Gallery" />)).querySelector(
      "button",
    );
    const toggle = (
      await render(<OptionTile label="Avatar" selected={false} />)
    ).querySelector("button");
    expect(action?.hasAttribute("aria-pressed")).toBe(false);
    expect(toggle?.getAttribute("aria-pressed")).toBe("false");
  });
});
