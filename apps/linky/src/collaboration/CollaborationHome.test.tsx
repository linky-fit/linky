import { en } from "@linky-fit/linky-core/i18n/en";
import { installDistribution } from "@linky-fit/linky-core/platform/features";
import { afterEach, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { CollaborationHome } from "./CollaborationHome";

vi.mock("@linky-fit/linky-core/react/collaboration/useCollaboration", () => ({
  useCashContacts: () => ({ offering: [], wanting: [] }),
  usePeerListings: () => ({ offered: [], wanted: [] }),
}));

afterEach(() => {
  installDistribution("unknown");
});

it.each(["appStore", "testFlight", "iosMarketplace"] as const)(
  "shows the proxy payment entry only where supported on %s",
  async (source) => {
    installDistribution(source);
    const home = await render(<CollaborationHome />);
    expect(home.textContent).toContain(en.collaborationBody);
    expect(Boolean(home.querySelector('[data-testid="open-proxy"]'))).toBe(
      source === "iosMarketplace",
    );
  },
);
