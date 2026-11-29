import {
  makeTestAppRegistry,
  testPlatformPorts,
} from "@linky-fit/linky-core/testing/appRegistry";
import { useMuteListSync } from "@linky-fit/linky-core/react/useMuteListSync";
import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { render, settle } from "../../test/render";
import { useNetworkReady } from "./useNetworkReady";

const sync = vi.hoisted(() => ({ muteList: vi.fn<() => Promise<boolean>>() }));
vi.mock(
  "@linky-fit/linky-core/state/contacts/muteList",
  async (importOriginal) => {
    const { Atom } = await import("effect/reactivity");
    return {
      ...(await importOriginal<
        typeof import("@linky-fit/linky-core/state/contacts/muteList")
      >()),
      syncMuteListAtom: Atom.make(() => sync.muteList),
    };
  },
);
vi.mock("@linky-fit/linkstr-react", async (importOriginal) => {
  const { Atom } = await import("effect/reactivity");
  return {
    ...(await importOriginal<typeof import("@linky-fit/linkstr-react")>()),
    muteListWatchAtom: Atom.make(null),
  };
});

const setPageVisible = (visible: boolean) =>
  act(async () => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: visible ? "visible" : "hidden",
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });

/** The mute list start merge as `PeopleSync` wires it. */
function MuteListSync() {
  const network = useNetworkReady();
  useMuteListSync({
    enabled: network.ready,
    pubkey: "f".repeat(64),
    retryKey: network.readyCount,
  });
  return null;
}

describe("the mute list start merge behind useNetworkReady", () => {
  it("waits for the device to be online, and retries a merge that could not fetch each time the app comes back", async () => {
    let online = false;
    sync.muteList.mockResolvedValueOnce(false).mockResolvedValue(true);
    const ports = testPlatformPorts();
    const registry = makeTestAppRegistry({
      ports: {
        ...ports,
        lifecycle: { ...ports.lifecycle, isOnline: () => online },
      },
    });
    await render(<MuteListSync />, registry);
    await settle();
    expect(sync.muteList).not.toHaveBeenCalled();

    online = true;
    await setPageVisible(true);
    await settle();
    expect(sync.muteList).toHaveBeenCalledTimes(1);

    await setPageVisible(false);
    await setPageVisible(true);
    await settle();
    expect(sync.muteList).toHaveBeenCalledTimes(2);

    await setPageVisible(false);
    await setPageVisible(true);
    await settle();
    expect(sync.muteList).toHaveBeenCalledTimes(2);
  });
});
