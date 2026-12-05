import { RegistryContext } from "@linky-fit/linkstr-react";
import { act, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  useEvoluServerProbes as useCoreEvoluServerProbes,
  useEvoluServers,
} from "@linky-fit/linky-core/react/settings/evolu";
import { useDeferredOnlineReady } from "../platform/useDeferredOnlineReady.web";
import { makeTestAppRegistry } from "../../test/webAppRegistry";
import { renderIntoDocument } from "../../test/renderIntoDocument";

/** The probes once startup network work may begin, as the settings screens run them. */
const useEvoluServerProbes = (opts?: {
  enabled?: boolean;
  probeIntervalMs?: number;
  probeTimeoutMs?: number;
}): void =>
  useCoreEvoluServerProbes({
    ...opts,
    canRunNetworkWork: useDeferredOnlineReady(),
  });

const recommended = [
  "wss://evolu.eu.freedomrelay.dev",
  "wss://evolu.linky.fit",
];
const custom = "wss://sync.example.com";

beforeEach(() => localStorage.clear());

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Evolu relay settings", () => {
  it.each([{ saved: [custom], configured: [...recommended, custom] }])(
    "keeps the recommended relays when saving $saved and reopening settings",
    async ({ saved, configured }) => {
      const registry = makeTestAppRegistry();
      function Settings() {
        const servers = useEvoluServers();
        return (
          <>
            <output>{JSON.stringify(servers.configuredUrls)}</output>
            <data>
              {JSON.stringify(
                servers.configuredUrls.map(servers.isRecommended),
              )}
            </data>
            <button onClick={() => servers.setServerUrls(saved)}>Save</button>
          </>
        );
      }
      const page = (
        <RegistryContext.Provider value={registry}>
          <Settings />
        </RegistryContext.Provider>
      );
      const view = await renderIntoDocument(page);
      expect(view.container.querySelector("output")?.textContent).toBe(
        JSON.stringify(recommended),
      );
      await act(async () => view.container.querySelector("button")?.click());
      expect(view.container.querySelector("output")?.textContent).toBe(
        JSON.stringify(configured),
      );
      await view.unmount();
      const reopened = await renderIntoDocument(page);
      expect(reopened.container.querySelector("output")?.textContent).toBe(
        JSON.stringify(configured),
      );
      expect(reopened.container.querySelector("data")?.textContent).toBe(
        JSON.stringify(configured.map((url) => recommended.includes(url))),
      );
      await reopened.unmount();
    },
  );

  it("shows recorded relay statuses on the first render of a settings page", async () => {
    vi.useFakeTimers();
    class OpeningWebSocket extends EventTarget {
      constructor() {
        super();
        queueMicrotask(() => this.dispatchEvent(new Event("open")));
      }
      close() {}
    }
    vi.stubGlobal("WebSocket", OpeningWebSocket);
    const registry = makeTestAppRegistry();
    function Shell() {
      useEvoluServerProbes();
      return null;
    }
    const shell = await renderIntoDocument(
      <RegistryContext.Provider value={registry}>
        <Shell />
      </RegistryContext.Provider>,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(150);
    });

    let firstRender: string | null = null;
    function Settings() {
      const { statusByUrl } = useEvoluServers();
      firstRender ??= JSON.stringify(statusByUrl);
      return null;
    }
    const page = await renderIntoDocument(
      <RegistryContext.Provider value={registry}>
        <Settings />
      </RegistryContext.Provider>,
    );
    expect(firstRender).toBe(
      JSON.stringify(
        Object.fromEntries(recommended.map((url) => [url, "connected"])),
      ),
    );
    await page.unmount();
    await shell.unmount();
  });

  it("skips WebSocket probing while disabled and stops when disabled again", async () => {
    vi.useFakeTimers();
    let openedCount = 0;
    let openImmediately = true;
    class CountingWebSocket extends EventTarget {
      constructor() {
        super();
        openedCount += 1;
        if (openImmediately) {
          queueMicrotask(() => this.dispatchEvent(new Event("open")));
        }
      }
      close() {}
    }
    vi.stubGlobal("WebSocket", CountingWebSocket);
    const registry = makeTestAppRegistry();

    let latestStatus: Readonly<Record<string, string>> = {};
    function Shell({ enabled }: { enabled: boolean }) {
      useEvoluServerProbes({ enabled, probeIntervalMs: 1000 });
      const { statusByUrl } = useEvoluServers();
      useEffect(() => {
        latestStatus = statusByUrl;
      });
      return null;
    }

    const view = await renderIntoDocument(
      <RegistryContext.Provider value={registry}>
        <Shell enabled={false} />
      </RegistryContext.Provider>,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(openedCount).toBe(0);

    await view.rerender(
      <RegistryContext.Provider value={registry}>
        <Shell enabled />
      </RegistryContext.Provider>,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(150);
    });
    expect(openedCount).toBe(recommended.length);
    expect(latestStatus).toEqual(
      Object.fromEntries(recommended.map((url) => [url, "connected"])),
    );

    await view.rerender(
      <RegistryContext.Provider value={registry}>
        <Shell enabled={false} />
      </RegistryContext.Provider>,
    );
    const countAfterDisable = openedCount;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(openedCount).toBe(countAfterDisable);

    // Re-enabling marks stale statuses as checking while the fresh probe runs.
    openImmediately = false;
    await view.rerender(
      <RegistryContext.Provider value={registry}>
        <Shell enabled />
      </RegistryContext.Provider>,
    );
    expect(latestStatus).toEqual(
      Object.fromEntries(recommended.map((url) => [url, "checking"])),
    );

    await view.unmount();
  });
});
