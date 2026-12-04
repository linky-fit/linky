import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "../test/render";
import { MessageInput } from "./message-input.web";

const typeInto = (area: HTMLTextAreaElement, value: string) => {
  const setValue = Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    "value",
  )?.set;
  setValue?.call(area, value);
  area.dispatchEvent(new Event("input", { bubbles: true }));
};

const pressEnter = (area: HTMLTextAreaElement, shiftKey = false) =>
  area.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Enter", shiftKey, bubbles: true }),
  );

const finePointer = (matches: boolean) =>
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches })),
  );

afterEach(() => vi.unstubAllGlobals());

describe("MessageInput on the web", () => {
  it("reports typed text and shows its placeholder only while empty", async () => {
    const onChangeText = vi.fn();
    const container = await render(
      <MessageInput
        value=""
        onChangeText={onChangeText}
        placeholder="Message"
      />,
    );
    const area = container.querySelector("textarea");
    if (!area) throw new Error("no textarea");
    expect(area.getAttribute("aria-label")).toBe("Message");
    expect(container.textContent).toContain("Message");
    await act(async () => typeInto(area, "Hello"));
    expect(onChangeText).toHaveBeenCalledWith("Hello");
  });

  it("sends on Enter from a mouse-and-keyboard browser and breaks the line on Shift+Enter", async () => {
    finePointer(true);
    const onSubmit = vi.fn();
    const container = await render(
      <MessageInput
        value="Hi"
        onChangeText={() => {}}
        onSubmit={onSubmit}
        placeholder="Message"
      />,
    );
    const area = container.querySelector("textarea");
    if (!area) throw new Error("no textarea");
    await act(async () => pressEnter(area, true));
    expect(onSubmit).not.toHaveBeenCalled();
    await act(async () => pressEnter(area));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("leaves Enter to break the line on a touch screen", async () => {
    finePointer(false);
    const onSubmit = vi.fn();
    const container = await render(
      <MessageInput
        value="Hi"
        onChangeText={() => {}}
        onSubmit={onSubmit}
        placeholder="Message"
      />,
    );
    const area = container.querySelector("textarea");
    if (!area) throw new Error("no textarea");
    await act(async () => pressEnter(area));
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("hands pasted images over instead of inserting them, and leaves pasted text to the field", async () => {
    const onPasteImages = vi.fn();
    const container = await render(
      <MessageInput
        value=""
        onChangeText={() => {}}
        onPasteImages={onPasteImages}
        placeholder="Message"
      />,
    );
    const area = container.querySelector("textarea");
    if (!area) throw new Error("no textarea");
    const paste = (files: File[]) => {
      const event = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "clipboardData", {
        value: { files, getData: () => "Image source URL" },
      });
      area.dispatchEvent(event);
      return event;
    };
    const image = new File([new Uint8Array(1)], "image.png", {
      type: "image/png",
    });

    expect((await act(async () => paste([image]))).defaultPrevented).toBe(true);
    expect(onPasteImages).toHaveBeenCalledExactlyOnceWith([image]);
    expect((await act(async () => paste([]))).defaultPrevented).toBe(false);
    expect(onPasteImages).toHaveBeenCalledOnce();
  });

  it("keeps the field focused while its trailing control is pressed", async () => {
    const container = await render(
      <MessageInput
        value="Hi"
        onChangeText={() => {}}
        placeholder="Message"
        trailing={<button type="button">Send</button>}
      />,
    );
    const mousedown = new Event("mousedown", {
      bubbles: true,
      cancelable: true,
    });
    await act(async () =>
      container.querySelector("button")?.dispatchEvent(mousedown),
    );

    expect(mousedown.defaultPrevented).toBe(true);
  });
});
