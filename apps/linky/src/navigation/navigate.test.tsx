import { router } from "expo-router";
import { act } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { setTestStack, TABS_ONLY } from "../../test/route";
import { useNavigate } from "./navigate";

describe("useNavigate", () => {
  const navigate = async () => {
    const seen: ReturnType<typeof useNavigate>[] = [];
    function Probe() {
      seen.push(useNavigate());
      return null;
    }
    await render(<Probe />);
    return () => {
      const latest = seen.at(-1);
      if (latest === undefined) throw new Error("not rendered");
      return latest;
    };
  };

  beforeEach(() => vi.mocked(router.push).mockClear());

  it("pushes a screen once when asked twice before expo-router applied the first push", async () => {
    const { push, pushRoute } = (await navigate())();
    push({ kind: "settingsLanguage" });
    pushRoute({ kind: "settingsLanguage" });
    expect(router.push).toHaveBeenCalledExactlyOnceWith("/settings/language");
  });

  it("pushes another screen right after", async () => {
    const { push } = (await navigate())();
    push({ kind: "settingsLanguage" });
    push({ kind: "settingsBlocked" });
    expect(vi.mocked(router.push).mock.calls).toEqual([
      ["/settings/language"],
      ["/settings/blocked"],
    ]);
  });

  it("pushes a screen again after expo-router applied it and went back", async () => {
    const latest = await navigate();
    latest().push({ kind: "settingsLanguage" });
    await act(async () =>
      setTestStack([...TABS_ONLY, { name: "settings/language" }]),
    );
    await act(async () => setTestStack(TABS_ONLY));
    latest().push({ kind: "settingsLanguage" });
    expect(vi.mocked(router.push).mock.calls).toEqual([
      ["/settings/language"],
      ["/settings/language"],
    ]);
  });
});
