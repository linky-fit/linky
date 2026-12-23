import { expect, it } from "vitest";
import { render } from "../test/render";
import { TopBar } from "./navigation";

it.each([true, false])(
  "shows the title in the case its translation has (large: %s)",
  async (large) => {
    const container = await render(
      <TopBar title="Datenschutz und Sicherheit" large={large} />,
    );
    expect(container.querySelector("[role=heading]")?.textContent).toBe(
      "Datenschutz und Sicherheit",
    );
  },
);
