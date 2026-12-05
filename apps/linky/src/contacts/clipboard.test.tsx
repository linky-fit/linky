import { en } from "@linky-fit/linky-core/i18n/en";
import { toastsAtom } from "@linky-fit/linky-core/state/shell/toasts";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { act } from "react";
import { Share } from "react-native";
import { afterEach, describe, expect, it, vi } from "vitest";
import { press } from "../../test/dom";
import { render } from "../../test/render";
import { useShareText } from "./clipboard";

function ShareButton() {
  const shareText = useShareText();
  return <button onClick={() => void shareText("npub1share")}>share</button>;
}

const shareWith = async (outcome: () => ReturnType<typeof Share.share>) => {
  vi.spyOn(Share, "share").mockImplementation(outcome);
  const registry = makeTestAppRegistry();
  const container = await render(<ShareButton />, registry);
  await press(container.querySelector("button"));
  await act(async () => {});
  return registry.get(toastsAtom).map(({ message }) => message);
};

const failure = (name: string, message: string) =>
  Object.assign(new Error(message), { name });

afterEach(() => {
  vi.restoreAllMocks();
});

describe("useShareText", () => {
  it("says sharing failed when the share sheet fails", async () => {
    expect(
      await shareWith(() => Promise.reject(failure("Error", "Share denied"))),
    ).toEqual([en.shareFailed]);
  });

  it.each([
    ["the browser's AbortError", failure("AbortError", "Share canceled")],
    ["a native cancellation", failure("Error", "User did cancel")],
    ["a dismissal", failure("Error", "Share sheet dismissed")],
  ])("says nothing for %s", async (_, error) => {
    expect(await shareWith(() => Promise.reject(error))).toEqual([]);
  });

  it("says nothing once shared", async () => {
    expect(
      await shareWith(() =>
        Promise.resolve({ action: "sharedAction", activityType: undefined }),
      ),
    ).toEqual([]);
  });
});
