// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installIosViewportHeal } from "./iosViewportHeal.web";

const SCREEN = { width: 390, height: 844 };

let innerHeight = SCREEN.height;
let root: HTMLElement;
let displays: string[];
const installed: Array<() => void> = [];

/** Records the listeners the heal adds, so each test starts without the previous one's. */
const recordListeners = (target: Document | Window) => {
  const add = target.addEventListener.bind(target);
  vi.spyOn(target, "addEventListener").mockImplementation(
    (type, listener, options) => {
      add(type, listener, options);
      installed.push(() => target.removeEventListener(type, listener, options));
    },
  );
};

const install = (standalone: boolean) => {
  Object.defineProperty(navigator, "standalone", {
    configurable: true,
    value: standalone,
  });
  installIosViewportHeal();
};

/** The keyboard closing: the field loses focus, and WebKit may leave the viewport short. */
const closeKeyboard = (field: HTMLElement, heightAfter: number) => {
  innerHeight = heightAfter;
  field.blur();
  vi.advanceTimersByTime(150);
};

beforeEach(() => {
  vi.useFakeTimers();
  innerHeight = SCREEN.height;
  vi.spyOn(window, "innerHeight", "get").mockImplementation(() => innerHeight);
  vi.spyOn(window.screen, "width", "get").mockReturnValue(SCREEN.width);
  vi.spyOn(window.screen, "height", "get").mockReturnValue(SCREEN.height);
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  root = document.body.appendChild(document.createElement("div"));
  root.id = "root";
  root.style.display = "flex";
  displays = [];
  // The heal reads the root's height while it is hidden, which makes WebKit lay the page out again.
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(
    function (this: HTMLElement) {
      if (this === root) displays.push(root.style.display);
      return 0;
    },
  );
  recordListeners(document);
  recordListeners(window);
});

afterEach(() => {
  installed.splice(0).forEach((remove) => remove());
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

const typeAndLeave = async (heightAfter: number) => {
  const field = document.body.appendChild(document.createElement("input"));
  field.focus();
  innerHeight = 500;
  window.dispatchEvent(new Event("resize"));
  closeKeyboard(field, heightAfter);
  await Promise.resolve();
};

describe("installIosViewportHeal", () => {
  it("makes WebKit measure the viewport again when it stays short after the keyboard closes", async () => {
    install(true);
    await typeAndLeave(SCREEN.height - 60);
    expect(displays).toEqual(["none"]);
    expect(root.style.display).toBe("flex");
  });

  it("leaves a viewport that came back to its height alone", async () => {
    install(true);
    await typeAndLeave(SCREEN.height);
    expect(displays).toEqual([]);
  });

  it("does nothing outside an installed iOS app", async () => {
    install(false);
    await typeAndLeave(SCREEN.height - 60);
    expect(displays).toEqual([]);
  });
});
