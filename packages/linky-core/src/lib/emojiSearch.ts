import type { Lang } from "../utils/lang";
import { REACTION_EMOJIS } from "./reactionEmojis";
const load: Record<Lang, () => Promise<readonly string[]>> = {
  cs: () => import("./emojiKeywords/cs").then((m) => m.default.split("\n")),
  de: () => import("./emojiKeywords/de").then((m) => m.default.split("\n")),
  en: () => import("./emojiKeywords/en").then((m) => m.default.split("\n")),
  pt: () => import("./emojiKeywords/pt").then((m) => m.default.split("\n")),
  sk: () => import("./emojiKeywords/sk").then((m) => m.default.split("\n")),
};
export type EmojiSearchIndex = readonly {
  readonly emoji: string;
  readonly terms: readonly string[];
}[];
const norm = (s: string) =>
  s.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase().trim();
const cache = new Map<Lang, Promise<EmojiSearchIndex>>();
export const loadEmojiSearchIndex = (lang: Lang): Promise<EmojiSearchIndex> => {
  const hit = cache.get(lang);
  if (hit) return hit;
  const ls: Lang[] = lang === "en" ? ["en"] : [lang, "en"];
  const p = Promise.all(ls.map((c) => load[c]()))
    .then((sets) =>
      REACTION_EMOJIS.map((emoji, i) => ({
        emoji,
        terms: [
          ...new Set(sets.flatMap((r) => (r[i] ?? "").split("|").map(norm))),
        ].filter(Boolean),
      })),
    )
    .catch((e: unknown) => {
      cache.delete(lang);
      throw e;
    });
  cache.set(lang, p);
  return p;
};
const rank = (t: string, q: string) =>
  t.startsWith(q)
    ? 0
    : t.split(/[\s:_-]+/u).some((w) => w.startsWith(q))
      ? 1
      : t.includes(q)
        ? 2
        : Infinity;
export const searchEmojis = (
  idx: EmojiSearchIndex,
  query: string,
  limit = Infinity,
): string[] => {
  const q = norm(query);
  if (!q) return [];
  return idx
    .map((e, i) => ({
      e: e.emoji,
      i,
      r: Math.min(...e.terms.map((t) => rank(t, q))),
    }))
    .filter((m) => Number.isFinite(m.r))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .slice(0, limit)
    .map((m) => m.e);
};
// Two chars keep `:)`/`:D` out; leading space keeps out times like `12:30`.
const SC = /(?:^|\s):([\p{L}\p{N}_+-]{2,})$/u;
export const getEmojiShortcodeQuery = (v: string, caret: number) => {
  const end = Math.max(0, Math.min(caret, v.length));
  const query = v.slice(0, end).match(SC)?.[1];
  return query === undefined
    ? null
    : { end, query, start: end - query.length - 1 };
};
export const applyEmojiShortcode = (
  v: string,
  sc: { readonly start: number; readonly end: number },
  emoji: string,
) => ({
  caret: sc.start + emoji.length + 1,
  value: `${v.slice(0, sc.start)}${emoji} ${v.slice(sc.end)}`,
});
