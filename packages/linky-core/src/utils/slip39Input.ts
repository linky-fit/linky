import { base64urlnopad, utils } from "@scure/base";
import { SLIP39_WORD_LIST } from "./slip39WordList";

const PREFIX = "linky-v1.";

// All 20 ten-bit word indexes, including metadata and checksum, fit in 25 bytes.
const shareWords = utils.chain(
  utils.radix2(10),
  utils.alphabet([...SLIP39_WORD_LIST]),
  utils.join(" "),
);

export const compactSlip39Input = (seed: string): string =>
  PREFIX + base64urlnopad.encode(shareWords.decode(seed));

export const normalizeSlip39Input = (value: string): string | null => {
  const input = value.trim();
  if (!input.startsWith(PREFIX)) {
    return input
      .toLowerCase()
      .split(/[\s,;]+/)
      .filter(Boolean)
      .join(" ");
  }
  const payload = input.slice(PREFIX.length);
  if (payload.length !== 34) return null;
  try {
    const bytes = base64urlnopad.decode(payload);
    return base64urlnopad.encode(bytes) === payload
      ? shareWords.encode(bytes)
      : null;
  } catch {
    return null;
  }
};
