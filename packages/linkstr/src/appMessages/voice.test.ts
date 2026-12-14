import { expect, it } from "vitest";
import { Option } from "effect";
import { encodeProfileContent, decodeProfileMetadata } from "../profiles/codec";
import { acceptsVoiceCalls, withVoiceCalls } from "./voice";

it("withdraws only Linky's call field and recognizes only the supported version", () => {
  const original = {
    name: "Alex",
    display_name: "Alex L.",
    website: "https://example.com",
    bot: false,
  };
  const decode = (fields: object) =>
    Option.getOrThrow(decodeProfileMetadata(JSON.stringify(fields)));
  expect(acceptsVoiceCalls(null)).toBe(false);
  expect(acceptsVoiceCalls(decode(original))).toBe(false);
  expect(
    acceptsVoiceCalls(decode({ ...original, linky_calls: "linky.voice.v2" })),
  ).toBe(false);
  const advertised = withVoiceCalls(decode(original), true);
  expect(acceptsVoiceCalls(advertised)).toBe(true);
  expect(JSON.parse(encodeProfileContent(advertised))).toEqual({
    ...original,
    linky_calls: "linky.voice.v1",
  });
  expect(
    JSON.parse(encodeProfileContent(withVoiceCalls(advertised, false))),
  ).toEqual(original);
});
