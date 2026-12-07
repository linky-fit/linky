import { describe, expect, it, vi } from "vitest";
import {
  loadProfilePicture,
  loadSharedProfile,
  renderProfilePage,
  resolveProfilePubkey,
} from "./_profilePage";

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
const EMPTY = { lightningAddress: null, status: null };
const PAGE_URL = `https://linky.fit/p/${NPUB}`;

describe("resolveProfilePubkey", () => {
  it("decodes an npub in any case without a lookup", async () => {
    const pubkey =
      "b5aebd498819f6ba9eb5875277ca9293884d25a42be06870cbadd2c3873fa94b";
    expect(await resolveProfilePubkey(NPUB)).toBe(pubkey);
    expect(await resolveProfilePubkey(NPUB.toUpperCase())).toBe(pubkey);
  });

  it("rejects an invalid npub and a malformed name", async () => {
    expect(await resolveProfilePubkey(`${NPUB.slice(0, -1)}x`)).toBeNull();
    expect(await resolveProfilePubkey("no spaces")).toBeNull();
  });
});

describe("profile picture", () => {
  it("drops a picture the page can't show safely", async () => {
    relayProfile.picture = "http://example.com/me.jpg";
    expect((await loadSharedProfile(NPUB))?.picture).toBeNull();
    relayProfile.picture = "data:text/html;base64,PHNjcmlwdD4=";
    expect((await loadSharedProfile(NPUB))?.picture).toBeNull();
    expect(await loadProfilePicture(NPUB)).toBeNull();
  });
});

describe("renderProfilePage", () => {
  it("escapes profile text in the preview tags and the embedded data", () => {
    const html = renderProfilePage(
      TEMPLATE,
      {
        ...EMPTY,
        npub: NPUB,
        name: 'Eve "</script><script>alert(1)</script>',
        picture: null,
        about: null,
      },
      PAGE_URL,
    );
    expect(html).not.toContain("<script>alert(1)");
    expect(html).toContain(
      "<title>Eve &quot;&lt;/script&gt;&lt;script&gt;alert(1)&lt;/script&gt; on Linky</title>",
    );
    expect(html).toContain('"npub":"npub1');
    expect(html).toContain("\\u003c/script>");
  });
});
