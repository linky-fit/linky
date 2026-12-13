import { SLIP39_WORD_LIST } from "./slip39WordList";

export const SLIP39_WORD_COUNT = 20;
const SLIP39_WORD_SET = new Set(SLIP39_WORD_LIST);

const splitSlip39Input = (value: string): readonly string[] =>
  value
    .toLowerCase()
    .trim()
    .split(/[\s,;]+/)
    .filter(Boolean);

export const normalizeSlip39Input = (value: string): string =>
  splitSlip39Input(value).join(" ");

export const emptySlip39Words = (): readonly string[] =>
  Array.from({ length: SLIP39_WORD_COUNT }, () => "");

export const slip39WordsToInput = (words: readonly string[]): string =>
  words.filter(Boolean).join(" ");

export const fillSlip39Words = (
  words: readonly string[],
  index: number,
  value: string,
): { nextIndex: number; overflow: number; words: readonly string[] } => {
  const tokens = splitSlip39Input(value);
  const next = [...words];
  if (tokens.length === 0) {
    next[index] = "";
    return { nextIndex: index, overflow: 0, words: next };
  }
  const writable = Math.min(tokens.length, SLIP39_WORD_COUNT - index);
  for (let i = 0; i < writable; i += 1) next[index + i] = tokens[i]!;
  const wordIsDone = tokens.length > 1 || /[\s,;]$/.test(value);
  return {
    nextIndex: wordIsDone
      ? Math.min(index + writable, SLIP39_WORD_COUNT - 1)
      : index,
    overflow: tokens.length - writable,
    words: next,
  };
};

export const analyzeSlip39Words = (
  words: readonly string[],
  activeIndex: number | null,
): {
  filledCount: number;
  invalidIndexes: readonly number[];
  isComplete: boolean;
  suggestions: readonly string[];
} => {
  const activeWord = activeIndex === null ? "" : (words[activeIndex] ?? "");
  const suggestions =
    activeWord && !SLIP39_WORD_SET.has(activeWord)
      ? SLIP39_WORD_LIST.filter((w) => w.startsWith(activeWord)).slice(0, 6)
      : [];
  const invalidIndexes = words.flatMap((word, i) =>
    !word ||
    SLIP39_WORD_SET.has(word) ||
    (i === activeIndex && suggestions.length > 0)
      ? []
      : [i],
  );
  return {
    filledCount: words.filter(Boolean).length,
    invalidIndexes,
    isComplete:
      words.length === SLIP39_WORD_COUNT &&
      words.every((w) => SLIP39_WORD_SET.has(w)),
    suggestions,
  };
};
