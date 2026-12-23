import { expect, it } from "vitest";
import { serializeContactGroups } from "../utils/contactGroups";
import {
  fitsContactText,
  MAX_CONTACT_TEXT_LENGTH,
  toContactText,
} from "./contactFields";

it("accepts text and group lists up to the column's length and no further", () => {
  const text = "a".repeat(MAX_CONTACT_TEXT_LENGTH);
  expect(toContactText(text)).toBe(text);
  expect(fitsContactText(`${text}a`)).toBe(false);

  const group = text.slice('[""]'.length);
  expect(fitsContactText(serializeContactGroups([group]))).toBe(true);
  expect(fitsContactText(serializeContactGroups([`${group}a`]))).toBe(false);
});
