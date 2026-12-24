import type { Article } from "../../article";
import { hynek } from "../../authors";
import { Body as CzechBody } from "./cs";
import { Body as EnglishBody } from "./en";
import { cover } from "./media";

export const article: Article = {
  publishedOn: "2026-10-01",
  author: hynek,
  cover,
  translations: {
    en: {
      title: "How to Get People to Use Bitcoin",
      description:
        "Adoption isn’t an optional bonus but a fundamental condition for bitcoin to actually be useful. What does it take to get people to spend bitcoin? For me, part of the answer came from our weekly lunch at the pub.",
      coverAlt: "The landlord of the Zlaté sele pub behind the bar",
      Body: EnglishBody,
    },
    cs: {
      title: "Jak přimět lidi používat bitcoin",
      description:
        "Adopce není bonus navíc, ale základní podmínka, aby bitcoin skutečně sloužil. Co lidi přiměje bitcoin utrácet? Část odpovědi jsem našel v hospodě, kam chodíme každý týden na oběd.",
      coverAlt: "Hostinský ze Zlatého Selete za výčepem",
      Body: CzechBody,
    },
  },
};
