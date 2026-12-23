import { useClearEvoluDatabase } from "@linky-fit/linky-core/react/settings/useEvoluSettings";
import { evoluStorageCommandsAtom } from "@linky-fit/linky-core/state/session/evoluSettings";
import { toastsAtom } from "@linky-fit/linky-core/state/shell/toasts";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { render } from "../../test/render";

afterEach(() => void vi.useRealTimers());

const HINT = /^No Evolu servers are enabled\..* Click once more to delete\.$/;

it("shows the no-backup warning only while a second tap clears the database", async () => {
  vi.useFakeTimers();
  const registry = makeTestAppRegistry();
  const wipeEvoluStorage = vi.fn(async () => {});
  registry.set(evoluStorageCommandsAtom, {
    read: () => ({ wipeEvoluStorage }),
  });
  function ClearButton() {
    const { requestClearDatabase } = useClearEvoluDatabase();
    return <button onClick={requestClearDatabase}>Clear</button>;
  }
  const screen = await render(<ClearButton />, registry);
  const press = () => act(async () => screen.querySelector("button")?.click());
  const messages = () => registry.get(toastsAtom).map((toast) => toast.message);

  await press();
  await act(async () => vi.advanceTimersByTime(4_999));
  expect(messages()).toEqual([expect.stringMatching(HINT)]);
  await act(async () => vi.advanceTimersByTime(1));
  expect(messages()).toEqual([]);

  await press();
  expect(wipeEvoluStorage).not.toHaveBeenCalled();
  await press();
  expect(wipeEvoluStorage).toHaveBeenCalledOnce();
  expect(messages()).toEqual([]);
});
