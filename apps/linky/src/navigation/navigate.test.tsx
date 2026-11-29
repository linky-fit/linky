import { router } from "expo-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { useNavigate } from "./navigate";

describe("useNavigate", () => {
  const navigate = async () => {
    const seen: ReturnType<typeof useNavigate>[] = [];
    function Probe() {
      seen.push(useNavigate());
      return null;
    }
    await render(<Probe />);
    const latest = seen.at(-1);
    if (latest === undefined) throw new Error("not rendered");
    return latest;
  };

  beforeEach(() => vi.mocked(router.push).mockClear());

  it("pushes a screen once when asked twice before expo-router applied the first push", async () => {
    const { push, pushRoute } = await navigate();
    push({ kind: "settingsLanguage" });
    pushRoute({ kind: "settingsLanguage" });
    expect(router.push).toHaveBeenCalledExactlyOnceWith("/settings/language");
  });

  it("pushes another screen right after", async () => {
    const { push } = await navigate();
    push({ kind: "settingsLanguage" });
    push({ kind: "settingsBlocked" });
    expect(vi.mocked(router.push).mock.calls).toEqual([
      ["/settings/language"],
      ["/settings/blocked"],
    ]);
  });
});
