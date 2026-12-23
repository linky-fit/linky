import { act, lazy } from "react";
import { AppState } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buttonNamed, press } from "../../test/dom";
import { makeOnlineRegistry } from "../../test/networkReady";
import { render, settle, unmountAll } from "../../test/render";
import { applyPwaUpdate } from "../platform/pwaUpdate.web";
import { RetriedScreen } from "./RetriedScreen";
import { ScreenRetryProvider } from "./ScreenRetryProvider";
import { withScreenRetry } from "./screenRetry";

vi.mock("../platform/pwaUpdate.web", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../platform/pwaUpdate.web")>()),
  applyPwaUpdate: vi.fn(),
}));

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
    vi.useRealTimers();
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

  it("loads by itself when opened again, and shows at once from then on", async () => {
    const { files, load } = routeFiles(screen);
    const Screen = lazyScreen(files);
    await render(<Screen />);
    await settle();
    await unmountAll();

    online = true;
    const second = await render(<Screen />);
    await settle();
    expect(second.textContent).toBe("The units screen");
    await unmountAll();

    load.mockClear();
    const third = await render(<Screen />);
    expect(third.textContent).toBe("The units screen");
    expect(load).not.toHaveBeenCalled();
  });

  it("shows on a retry what another copy of the screen downloaded meanwhile", async () => {
    const { files } = routeFiles(screen);
    const Screen = lazyScreen(files);
    const first = await render(<Screen />);
    await settle();

    online = true;
    const second = await render(<Screen />);
    await settle();
    expect(second.textContent).toBe("The units screen");

    await press(buttonNamed(first, "Try again"));
    await settle();
    expect(first.textContent).toBe("The units screen");
  });

  it("shows when another copy downloads it between this one's render and its effects", async () => {
    const loaded = vi.fn<() => typeof Units | null>(() => Units);
    loaded.mockReturnValueOnce(null);
    const container = await render(
      <RetriedScreen
        screen={{ file: FILE, load: async () => Units, loaded }}
        props={{}}
      />,
    );
    await settle();
    expect(container.textContent).toBe("The units screen");
  });

  it("loads by itself once the device is back online", async () => {
    vi.useFakeTimers();
    vi.spyOn(AppState, "currentState", "get").mockReturnValue("active");
    const device = makeOnlineRegistry();
    device.setOnline(false);
    const { files } = routeFiles(screen);
    const Screen = lazyScreen(files);
    const container = await render(<Screen />, device.registry);
    expect(container.textContent).toContain("This screen didn't load");

    online = true;
    device.setOnline(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(container.textContent).toBe("The units screen");
  });

  it("offers a reload, and reloads only on a tap, when the server no longer has the screen", async () => {
    server.mockImplementation(async () => new Response(null, { status: 404 }));
    const { files } = routeFiles(screen);
    const Screen = lazyScreen(files);
    const container = await render(<Screen />);
    await settle();
    expect(server).toHaveBeenCalledWith(
      SCRIPT,
      expect.objectContaining({ method: "HEAD" }),
    );
    expect(container.textContent).toContain("Linky was updated");
    expect(applyPwaUpdate).not.toHaveBeenCalled();

    await press(buttonNamed(container, "Reload app"));
    expect(applyPwaUpdate).toHaveBeenCalledOnce();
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
