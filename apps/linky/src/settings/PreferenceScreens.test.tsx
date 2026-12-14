import { expect, it } from "vitest";
import { render } from "../../test/render";
import { ExperimentalScreen } from "./PreferenceScreens";

it("shows an empty Experimental screen without a group switch", async () => {
  const screen = await render(<ExperimentalScreen />);
  expect(screen.textContent).toContain("No experimental features right now");
  expect(screen.querySelector('[role="switch"]')).toBeNull();
});
