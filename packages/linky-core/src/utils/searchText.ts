/** Text as searches compare it: lowercased and without diacritics, so `dvorak` finds `Dvořák`. */
export const normalizeSearchText = (value: string): string =>
  value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
