import { expect, it } from "vitest";
import { normalizeSearchText } from "./searchText";

it.each([
  ["Dvořák", "dvorak"],
  ["  KRÁLOVÁ ", "kralova"],
  ["Jürgen", "jurgen"],
  // The same name with combining accents, as some keyboards and profiles write it.
  ["Dvořák".normalize("NFD"), "dvorak"],
])("compares %s as %s", (text, normalized) => {
  expect(normalizeSearchText(text)).toBe(normalized);
});
