import { AtomRegistry, RegistryContext } from "@linky-fit/linkstr-react";
import React, { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { testPlatformPorts } from "../../test/webAppRegistry";
import { renderIntoDocument } from "../../test/renderIntoDocument";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import {
  evoluServersAtom,
  evoluStorageCommandsAtom,
} from "@linky-fit/linky-core/state/session/evoluSettings";
import { useClearEvoluDatabase } from "@linky-fit/linky-core/react/settings/useEvoluSettings";

const pushToast = vi.hoisted(() => vi.fn<(message: string) => void>());
vi.mock("@linky-fit/linky-core/react/shell", async () =>
  (await import("../../test/shellHooks")).shellHooksMock({
    pushToast: (message) => pushToast(message),
  }),
);

const SERVER = "https://evolu.example";

const mountClear = async () => {
  const wipeEvoluStorage = vi.fn(async () => {});
  const registry = AtomRegistry.make({
    initialValues: [
      [platformAtom, testPlatformPorts()],
      [
        evoluServersAtom,
        {
          configuredUrls: [SERVER],
          disabledUrls: [],
          statusByUrl: {},
          reloadRequired: false,
        },
      ],
      [evoluStorageCommandsAtom, { read: () => ({ wipeEvoluStorage }) }],
    ],
  });
  const result: { current: ReturnType<typeof useClearEvoluDatabase> | null } = {
    current: null,
  };
  const Harness = () => {
    const clear = useClearEvoluDatabase();
    React.useEffect(() => {
      result.current = clear;
    });
    return null;
  };
  const read = () => {
    if (result.current === null) throw new Error("hook not mounted");
    return result.current;
  };
  const view = await renderIntoDocument(
    <RegistryContext.Provider value={registry}>
      <Harness />
    </RegistryContext.Provider>,
  );
  return { read, unmount: view.unmount, wipeEvoluStorage };
};

describe("useClearEvoluDatabase", () => {
  afterEach(() => {
    pushToast.mockClear();
  });

  it("arms, then clears the database only on the second request", async () => {
    const { read, unmount, wipeEvoluStorage } = await mountClear();

    act(() => read().requestClearDatabase());
    expect(read().clearDatabaseArmed).toBe(true);
    expect(pushToast).toHaveBeenCalledWith("deleteArmedHint");
    expect(wipeEvoluStorage).not.toHaveBeenCalled();

    act(() => read().requestClearDatabase());
    expect(read().clearDatabaseArmed).toBe(false);
    expect(wipeEvoluStorage).toHaveBeenCalledTimes(1);

    await unmount();
  });
});
