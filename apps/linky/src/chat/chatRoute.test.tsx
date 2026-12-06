import { swipeReplySystemEdge } from "@linky-fit/ui";
import { describe, expect, it, vi } from "vitest";
import { render } from "../../test/render";

const screenOptions = vi.hoisted(() => vi.fn());
vi.mock("expo-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("expo-router")>()),
  Stack: {
    Screen: ({ options }: { readonly options: unknown }) => {
      screenOptions(options);
      return null;
    },
  },
}));
vi.mock("./ChatScreen", () => ({ ChatScreen: () => null }));

import ChatRoute from "../../app/(app)/chat/[id]";

describe("the chat route", () => {
  it("leaves iOS's back swipe to the screen's edge, so a right swipe on a message replies", async () => {
    await render(<ChatRoute />);
    expect(screenOptions).toHaveBeenCalledWith({
      gestureResponseDistance: { end: swipeReplySystemEdge },
    });
  });
});
