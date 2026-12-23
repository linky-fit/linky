import { lazy } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buttonNamed, press } from "../../test/dom";
import { render, settle } from "../../test/render";
import { ScreenRetryProvider } from "./ScreenRetryProvider";
import { withScreenRetry } from "./screenRetry";

const FILE = "./(app)/settings/units.tsx";
const SCRIPT = "https://linky.test/_expo/static/js/web/units-1.js";
const Units = () => <p>The units screen</p>;

/** What Expo's loader rejects with when a script does not download. */
const downloadFailure = () =>
  Object.assign(new Error(`Loading module ${SCRIPT} failed.`), {
    name: "AsyncRequireError",
    request: SCRIPT,
  });

/** The app's route files with one lazy screen, whose loads answer as `next` says. */
const routeFiles = (next: () => { default: typeof Units }) => {
  const load = vi.fn<(file: string) => Promise<{ default: typeof Units }>>(
    async () => next(),
  );
  return { load, files: Object.assign(load, { keys: () => [FILE] }) };
};

/** The screen as expo-router renders it: one `lazy` per file for the page's life. */
const lazyScreen = (
  files: ReturnType<typeof routeFiles>["files"],
  file = FILE,
) => {
  const Screen = lazy(async () => withScreenRetry(files)(file));
  return () => (
    <ScreenRetryProvider>
      <Screen />
    </ScreenRetryProvider>
  );
};

describe("withScreenRetry", () => {
  let online = true;
  const server = vi.fn(async () => new Response(null, { status: 200 }));
  const screen = () => {
    if (!online) throw downloadFailure();
    return { default: Units };
  };

  beforeEach(() => {
    online = false;
    server.mockImplementation(async () => new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", server);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("says that the screen did not load, keeps back, and shows it once a retry downloads it", async () => {
    const { files } = routeFiles(screen);
    const Screen = lazyScreen(files);
    const container = await render(<Screen />);
    await settle();
    expect(container.textContent).toContain("This screen didn't load");
    expect(container.querySelector("[data-testid=topbar-back]")).not.toBeNull();

    await press(buttonNamed(container, "Try again"));
    await settle();
    expect(container.textContent).toContain("This screen didn't load");

    online = true;
    await press(buttonNamed(container, "Try again"));
    await settle();
    expect(container.textContent).toBe("The units screen");
  });

  it("leaves other failures, the root layout and screens already loaded to expo-router", async () => {
    const crash = routeFiles(() => {
      throw new TypeError("broken screen");
    });
    await expect(withScreenRetry(crash.files)(FILE)).rejects.toThrow(
      "broken screen",
    );

    const { files } = routeFiles(screen);
    await expect(withScreenRetry(files)("./_layout.tsx")).rejects.toThrow(
      "Loading module",
    );

    const loaded = { default: Units };
    const ready = Object.assign(
      () => Object.assign(Promise.resolve(loaded), { _result: loaded }),
      { keys: () => [FILE] },
    );
    expect(withScreenRetry(ready)(FILE)).toBe(loaded);
  });
});
