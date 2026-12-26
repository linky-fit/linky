import { describe, expect, it, vi } from "vitest";
import {
  loadProfilePicture,
  loadSharedProfile,
  renderProfilePage,
} from "./_profilePage";

const relayProfile = vi.hoisted(() => ({
  picture: "",
  lud16: "alice@example.test",
}));
const delay = vi.hoisted(() => ({ next: false }));
vi.mock("nostr-tools/pool", () => ({
  SimplePool: class {
    get = async (_relays: string[], filter: { kinds: number[] }) => {
      if (delay.next) {
        delay.next = false;
        return new Promise(() => {});
      }
      return filter.kinds.includes(0)
        ? { content: JSON.stringify(relayProfile), tags: [] }
        : null;
    };
    destroy = () => {};
  },
}));

const NPUB = "npub1kkht6jvgr8mt4844saf80j5jjwyy6fdy90sxsuxt4hfv8pel499s96jvz8";
const TEMPLATE =
  "<html><head><title>Linky</title></head><body><div id=root></div></body></html>";
const EMPTY = { lightningAddress: null, status: null };
const PAGE_URL = `https://linky.fit/p/${NPUB}`;

it("omits a payment address when returning before the last relay", async () => {
  expect((await loadSharedProfile(NPUB))?.profile.lightningAddress).toBe(
    relayProfile.lud16,
  );
  delay.next = true;
  expect((await loadSharedProfile(NPUB))?.profile.lightningAddress).toBeNull();
});

describe("profile picture", () => {
  it("drops a picture the page can't show safely", async () => {
    relayProfile.picture = "http://example.com/me.jpg";
    expect((await loadSharedProfile(NPUB))?.profile.picture).toBeNull();
    relayProfile.picture = "data:text/html;base64,PHNjcmlwdD4=";
    expect((await loadSharedProfile(NPUB))?.profile.picture).toBeNull();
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
