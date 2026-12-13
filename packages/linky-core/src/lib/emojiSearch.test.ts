import { expect, it } from "vitest";
import { LANGS } from "../utils/lang";
import { loadEmojiSearchIndex, searchEmojis } from "./emojiSearch";
import { REACTION_EMOJIS } from "./reactionEmojis";

const bicycle = {
  cs: "jízdní kolo",
  de: "Fahrrad",
  en: "bicycle",
  pt: "bicicleta",
  sk: "bicykel",
};

it.each(LANGS)(
  "keeps %s emoji keywords aligned with the picker",
  async (lang) => {
    const { default: keywords } = await import(`./emojiKeywords/${lang}.ts`);
    expect(keywords.split("\n")).toHaveLength(REACTION_EMOJIS.length);

    const index = await loadEmojiSearchIndex(lang);
    expect(searchEmojis(index, bicycle[lang])).toContain("🚲");
    expect(searchEmojis(index, "thumbsup")).toContain("👍");
  },
);
