import { expect, type Page } from "@playwright/test";
import * as h from "./helpers";

const SALTED = "[0-9a-f]{16}";
const expectPhoto = async (p: Page, title: string) => {
  const photo = h.shown(p.getByRole("img", { name: title }));
  await h.see(photo);
  await h.imgLoaded(photo);
};

h.test(
  "a listing and the cash intent reach a contact who saved the author back",
  async ({ bootAccount: boot }) => {
    const blobs = new Map<string, Buffer>();
    const [a, b] = await Promise.all([
      boot("A", { blossom: blobs, singleLoad: true }),
      boot("B", { blossom: blobs, singleLoad: true }),
    ]);
    const [ap, bp] = [a.page, b.page];
    await h.saveContact(ap, b.identity.npub);
    await h.saveContact(bp, a.identity.npub);
    await h.go(bp, "collaboration/listings");
    await h.cnt(bp.getByTestId("peer-listing"), 0);
    await h.go(ap, "collaboration/listings/new");
    await ap.getByTestId("listing-title").fill("Eggs from the garden");
    await ap.getByTestId("listing-amount").fill("90");
    await ap.getByTestId("listing-unit").fill("per 10 pieces");
    await ap
      .getByTestId("listing-description")
      .fill("Free range.\nPick up in Brno.");
    await h.pickFile(ap, ap.getByTestId("listing-image-add"), {
      name: "eggs.png",
      mimeType: "image/png",
      buffer: await h.makeTestPng(ap, "#e0a030"),
    });
    await h.see(ap.getByTestId("listing-image").locator("img"));
    await ap.getByTestId("listing-save").click();
    await h.at(ap, "collaboration/listings");
    const own = ap.getByTestId("own-listing");
    await h.cnt(own, 1);
    for (const s of ["Eggs from the garden", "90 sat"]) await h.has(own, s);
    await h.go(ap, "collaboration/cash");
    const haveCash = ap.getByRole("radio", { name: "I have cash" });
    await haveCash.click();
    await h.attr(haveCash, "aria-checked", "true");
    await h.go(bp, "collaboration/listings");
    const peer = bp.getByTestId("peer-listing");
    await h.cnt(peer, 1, 60_000);
    for (const s of ["Eggs from the garden", "per 10 pieces", "90 sat"])
      await h.has(peer, s);
    await peer.click();
    await expectPhoto(bp, "Eggs from the garden");
    await h.teq(
      bp.getByTestId("listing-description"),
      "Free range.\nPick up in Brno.",
    );
    await h.see(bp.getByTestId("listing-reply"));
    await h.go(bp, "collaboration/cash");
    await expect(h.hdg(bp, "Offer cash").locator("..")).not.toContainText(
      "None of your contacts yet",
      {
        timeout: 60_000,
      },
    );
    await h.go(bp, "collaboration");
    await h.has(bp.getByTestId("open-listings"), "1 listing");
    await h.has(bp.getByTestId("open-cash"), "1 contact exchanges");
    await h.go(bp, "collaboration/listings");
    await peer.click();
    await bp.getByTestId("listing-reply").click();
    await h.routeMatch(bp, /^chat\/[^/]+$/);
    await h.has(bp.getByTestId("chat-compose"), "Eggs from the garden");
    await h.visible(bp, "chat-input").fill("Are there any left?");
    await h.tap(bp, "Send");
    const sent = h.msgDir(bp, "out");
    await h.has(
      sent.getByTestId("chat-shared-listing"),
      "Eggs from the garden",
    );
    await h.has(sent, "Are there any left?");
    await expect(bp.getByTestId("chat-compose")).not.toContainText(
      "Eggs from the garden",
    );
    await h.go(ap, "contacts");
    await h.savedContactRows(ap).first().click();
    await h.routeMatch(ap, /^chat\/[^/]+$/);
    const chatUrl = ap.url();
    const rx = h.msgDir(ap, "in");
    await h.has(rx, "Are there any left?", 60_000);
    await expect(rx).not.toContainText("linky:listing:v1:");
    const card = rx.getByTestId("chat-shared-listing");
    for (const s of ["Your listing", "Free range."]) await h.has(card, s);
    await card.click();
    await h.routeMatch(
      ap,
      new RegExp(`^collaboration/listing/${SALTED}/m/${SALTED}$`),
    );
    await h.see(h.hdg(ap, "Eggs from the garden"));
    await expectPhoto(ap, "Eggs from the garden");
    await ap.getByRole("button", { name: "Back" }).click();
    await expect(ap).toHaveURL(chatUrl);
    await h.go(ap, "collaboration/listings");
    await own.click();
    await ap.getByTestId("listing-edit").click();
    await h.routeMatch(ap, /^collaboration\/listings\/[^/]+$/);
    await ap.getByRole("button", { name: "Remove listing" }).click();
    await h.at(ap, "collaboration/listings");
    await h.cnt(own, 0);
    await h.go(bp, "collaboration/listings");
    await h.cnt(peer, 0, 60_000);
  },
);
