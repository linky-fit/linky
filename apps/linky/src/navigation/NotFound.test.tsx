import { Redirect, router } from "expo-router";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buttonNamed, press } from "../../test/dom";
import { render } from "../../test/render";
import { inboundLinks } from "../links/pendingLinks";
import { NotFound } from "./NotFound";

describe("NotFound", () => {
  afterEach(() => {
    inboundLinks.reset();
    vi.mocked(Redirect).mockClear();
    vi.mocked(router.replace).mockClear();
  });

  it("says the page does not exist and opens the app's home", async () => {
    const container = await render(<NotFound />);
    expect(container.textContent).toContain("This page does not exist");
    expect(Redirect).not.toHaveBeenCalled();

    await press(buttonNamed(container, "Open Linky"));
    expect(router.replace).toHaveBeenCalledWith("/");
  });

  it("opens home, where the shell takes it, when a link came along or arrives", async () => {
    await render(<NotFound />);
    await act(async () => {
      inboundLinks.offer({
        link: { _tag: "Route", route: "contacts" },
        source: "fragment",
      });
    });
    expect(vi.mocked(Redirect).mock.lastCall?.[0]).toEqual({ href: "/" });
  });
});
