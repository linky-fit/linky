import type { Lang } from "../utils/lang";
import { normalizeSearchText } from "../utils/searchText";
import { REACTION_EMOJIS } from "./reactionEmojis";

/** Emoji → its `|`-joined name, shortcodes and keywords. */
type EmojiKeywords = Readonly<Record<string, string>>;

// Generated for REACTION_EMOJIS from emojibase-data 18.0.0 (English names,
// tags, GitHub and Slack shortcodes) and CLDR 49 annotations (other languages).
// Each language is its own chunk, loaded on the first search.
const keywordLoaders: Record<Lang, () => Promise<EmojiKeywords>> = {
  cs: () => import("./emojiKeywords/cs.json").then((data) => data.default),
  de: () => import("./emojiKeywords/de.json").then((data) => data.default),
  en: () => import("./emojiKeywords/en.json").then((data) => data.default),
  pt: () => import("./emojiKeywords/pt.json").then((data) => data.default),
  sk: () => import("./emojiKeywords/sk.json").then((data) => data.default),
};

export interface EmojiSearchEntry {
  readonly emoji: string;
  /** Lowercased, without diacritics. */
  readonly terms: readonly string[];
}

/** The searchable emojis in catalog order. */
export type EmojiSearchIndex = readonly EmojiSearchEntry[];

export const buildEmojiSearchIndex = (
  keywordSets: readonly EmojiKeywords[],
): EmojiSearchIndex =>
  REACTION_EMOJIS.map((emoji) => ({
    emoji,
    terms: [
      ...new Set(
        keywordSets.flatMap((keywords) =>
          (keywords[emoji] ?? "").split("|").map(normalizeSearchText),
        ),
      ),
    ].filter(Boolean),
  }));

const indexes = new Map<Lang, Promise<EmojiSearchIndex>>();

/** English always joins the user's language, so `:thumbsup` and other shortcodes work everywhere. */
export const loadEmojiSearchIndex = (lang: Lang): Promise<EmojiSearchIndex> => {
  const cached = indexes.get(lang);
  if (cached) return cached;
  const languages: Lang[] = lang === "en" ? ["en"] : [lang, "en"];
  const loading = Promise.all(languages.map((code) => keywordLoaders[code]()))
    .then(buildEmojiSearchIndex)
    .catch((error: unknown) => {
      // A chunk that failed to load, e.g. offline before it was cached, is retried on the next search.
      indexes.delete(lang);
      throw error;
    });
  indexes.set(lang, loading);
  return loading;
};

const termRank = (term: string, query: string): number => {
  if (term.startsWith(query)) return 0;
  if (term.split(/[\s:_-]+/u).some((word) => word.startsWith(query))) return 1;
  return term.includes(query) ? 2 : Number.POSITIVE_INFINITY;
};

/**
 * Emojis whose name, shortcode or keyword matches `query`: prefixes first, then word prefixes, then substrings.
 * Exact matches rank as prefixes so the catalog order, common faces first, beats rare exact keywords: `10` offers 💯 before 🕙.
 */
export const searchEmojis = (
  index: EmojiSearchIndex,
  query: string,
  limit = Number.POSITIVE_INFINITY,
): string[] => {
  const normalizedQuery = normalizeSearchText(query);
  if (!normalizedQuery) return [];
  return index
    .map((entry, order) => ({
      emoji: entry.emoji,
      order,
      rank: Math.min(
        ...entry.terms.map((term) => termRank(term, normalizedQuery)),
      ),
    }))
    .filter((match) => Number.isFinite(match.rank))
    .sort((left, right) => left.rank - right.rank || left.order - right.order)
    .slice(0, limit)
    .map((match) => match.emoji);
};

/** The part of a draft that a picked emoji replaces. */
interface DraftRange {
  readonly end: number;
  readonly start: number;
}

export interface EmojiShortcodeQuery extends DraftRange {
  readonly query: string;
}

export interface EmoticonMatch extends DraftRange {
  readonly emoji: string;
}

// Keys are lowercase and noseless: `:-D` is looked up as `:d`. `8-)` and `b-)`
// keep their nose, because `8)` and `b)` number list items.
const EMOTICONS: ReadonlyMap<string, string> = new Map([
  [":)", "🙂"],
  [":]", "🙂"],
  ["=)", "🙂"],
  [":))", "😄"],
  [":d", "😀"],
  ["=d", "😀"],
  ["xd", "😆"],
  [":')", "😂"],
  ["^^", "😊"],
  ["^_^", "😊"],
  [";)", "😉"],
  [";]", "😉"],
  [":p", "😛"],
  [";p", "😜"],
  [":*", "😘"],
  [";*", "😘"],
  [":(", "🙁"],
  [":[", "🙁"],
  ["=(", "🙁"],
  [":((", "😞"],
  [":'(", "😢"],
  ["t_t", "😭"],
  [":/", "😕"],
  [":\\", "😕"],
  [":|", "😐"],
  ["-_-", "😑"],
  [":s", "😖"],
  [":o", "😮"],
  [":$", "😳"],
  [":x", "🤐"],
  [">:(", "😠"],
  [">:)", "😈"],
  ["o:)", "😇"],
  ["0:)", "😇"],
  ["8-)", "😎"],
  ["b-)", "😎"],
  ["<3", "❤️"],
  ["</3", "💔"],
]);

/** The emoji for the emoticon the caret ends, such as `:)` or `:-D`. */
export const getEmoticonMatch = (
  value: string,
  caret: number,
): EmoticonMatch | null => {
  const end = Math.max(0, Math.min(caret, value.length));
  const token = value.slice(0, end).match(/\S+$/u)?.[0];
  if (token === undefined) return null;
  const emoji = EMOTICONS.get(
    token
      .toLowerCase()
      .replace("’", "'") // iOS types curly apostrophes
      .replace(/([:;=]'?)-/u, "$1"),
  );
  return emoji ? { emoji, end, start: end - token.length } : null;
};

// Two characters keep unfinished emoticons like `:o` out, and the leading space keeps out times like `12:30`.
const SHORTCODE_PATTERN = /(?:^|\s):([\p{L}\p{N}_+-]{2,})$/u;

/** The `:query` the caret ends, as typed before picking an emoji. */
export const getEmojiShortcodeQuery = (
  value: string,
  caret: number,
): EmojiShortcodeQuery | null => {
  const safeCaret = Math.max(0, Math.min(caret, value.length));
  const query = value.slice(0, safeCaret).match(SHORTCODE_PATTERN)?.[1];
  if (query === undefined) return null;
  return { end: safeCaret, query, start: safeCaret - query.length - 1 };
};

export const replaceWithEmoji = (
  value: string,
  range: DraftRange,
  emoji: string,
): { caret: number; value: string } => {
  const replacement = `${emoji} `;
  return {
    caret: range.start + replacement.length,
    value: `${value.slice(0, range.start)}${replacement}${value.slice(range.end)}`,
  };
};
