import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { useInboxToastRoute } from "../proxy/openOffer";
import { useAppActive } from "../shell/useAppActive";
import { useObserveOpenChat } from "./openChat";

function Conversation() {
  useObserveOpenChat("peer");
  const route = useInboxToastRoute(useAppActive());
  return <div>{route.kind}</div>;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("a conversation left open in the background on desktop does not suppress live messages", async () => {
  vi.stubGlobal("linkyDesktop", { notify: vi.fn() });
  const focus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
  const view = await render(<Conversation />);
  expect(view.textContent).toBe("none");

  focus.mockReturnValue(true);
  await act(() => {
    window.dispatchEvent(new Event("focus"));
  });
  expect(view.textContent).toBe("chat");

  focus.mockReturnValue(false);
  await act(() => {
    window.dispatchEvent(new Event("blur"));
  });
  expect(view.textContent).toBe("none");
});
