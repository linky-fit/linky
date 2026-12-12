import { describe, expect, it, vi } from "vitest";
import * as P from "./_profilePage";

const relayProfile = vi.hoisted(() => ({ picture: "" }));
vi.mock("nostr-tools/pool", () => ({
  SimplePool: class {
    get = async (_relays: string[], filter: { kinds: number[] }) =>
      filter.kinds.includes(0)
        ? { content: JSON.stringify(relayProfile), tags: [] }
        : null;
    destroy = () => {};
  },
}));

const NPUB = "npub1kkht6jvgr8mt4844saf80j5jjwyy6fdy90sxsuxt4hfv8pel499s96jvz8";
const TEMPLATE =
  "<html><head><title>Linky</title></head><body><div id=root></div></body></html>";

describe("profile picture", () => {
  it("drops a picture the page can't show safely", async () => {
    relayProfile.picture = "http://example.com/me.jpg";
    expect((await P.loadSharedProfile(NPUB))?.picture).toBeNull();
    relayProfile.picture = "data:text/html;base64,PHNjcmlwdD4=";
    expect((await P.loadSharedProfile(NPUB))?.picture).toBeNull();
    expect(await P.loadProfilePicture(NPUB)).toBeNull();
  });
});

describe("renderProfilePage", () => {
  it("escapes profile text in the preview tags and the embedded data", () => {
    const html = P.renderProfilePage(
      TEMPLATE,
      {
        npub: NPUB,
        name: 'Eve "</script><script>alert(1)</script>',
        picture: null,
        about: null,
        lightningAddress: null,
        status: null,
      },
      `https://linky.fit/p/${NPUB}`,
    );
    expect(html).not.toContain("<script>alert(1)");
    expect(html).toContain(
      "<title>Eve &quot;&lt;/script&gt;&lt;script&gt;alert(1)&lt;/script&gt; on Linky</title>",
    );
    expect(html).toContain('"npub":"npub1');
    expect(html).toContain("\\u003c/script>");
  });
});
