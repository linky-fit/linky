import { expect, it } from "vitest";
import { profileLinks } from "./sharedProfile";

const npub = "npub1kkht6jvgr8mt4844saf80j5jjwyy6fdy90sxsuxt4hfv8pel499s96jvz8";
const web = `https://app.linky.fit/#add/${npub}`;

it("offers the installed app and the web app for NFC profiles", () => {
  expect(profileLinks(npub, "?nfc=1")).toEqual({
    app: `linky://add/${npub}`,
    web,
  });
});

it("keeps the web action for ordinary shares", () => {
  expect(profileLinks(npub, "")).toEqual({ app: null, web });
});
