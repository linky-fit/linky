import type { Article } from "../../article";
import { dejv } from "../../authors";
import { Body as CzechBody } from "./cs";
import { Body as EnglishBody } from "./en";
import { cover } from "./media";

export const article: Article = {
  publishedOn: "2026-12-15",
  author: dejv,
  cover,
  translations: {
    en: {
      title:
        "Linky 26.12.3 brings Cashu mint choices and group conversations for everyone",
      description:
        "Review Cashu payments from new mints, see which contacts trust them and choose which mint pays. Anyone can now start a group conversation and pin it.",
      coverAlt:
        "Reviewing a 2100 sat Cashu payment from Mia at a new mint next to a contacts list where a Saturday bike ride group is swiped right to pin",
      Body: EnglishBody,
    },
    cs: {
      title:
        "Linky 26.12.3 přináší volbu Cashu mintů a skupinové konverzace pro všechny",
      description:
        "Posuďte Cashu platby z nových mintů, podívejte se, kdo z kontaktů jim důvěřuje, a vyberte si mint při placení. Skupinovou konverzaci teď založí každý.",
      coverAlt:
        "Kontrola Cashu platby 2100 sat od Mii z nového mintu vedle seznamu kontaktů, kde se skupina pro sobotní vyjížďku na kole připíná přejetím doprava",
      Body: CzechBody,
    },
  },
};
