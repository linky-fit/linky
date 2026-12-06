import { expect, it } from "vitest";
import { render } from "../../test/render";
import { TopEdgeColor } from "./TopEdgeColor";

it("gives WebKit a fixed, full-width top edge in the app's colour that paints nothing", async () => {
  const container = await render(<TopEdgeColor color="#070b14" />);
  const edge = container.querySelector<HTMLElement>(
    "[data-testid=top-edge-color]",
  );
  expect(edge?.style).toMatchObject({
    position: "fixed",
    top: "0px",
    left: "0px",
    right: "0px",
    height: "12px",
    zIndex: "2147483647",
    pointerEvents: "none",
    backgroundColor: "rgb(7, 11, 20)",
    backgroundClip: "text",
  });
});
