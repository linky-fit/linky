import type { Article } from "../../article";
import { dejv } from "../../authors";
import { Body as CzechBody } from "./cs";
import { Body as EnglishBody } from "./en";
import { cover } from "./media";

export const article: Article = {
  publishedOn: "2026-12-13",
  author: dejv,
  cover,
  translations: {
    en: {
      title:
        "Linky 26.12.2 – react in one gesture and write your profile to an NFC tag",
      description:
        "Hold a message and slide to react, write your profile to an NFC tag, and pay a Lightning invoice while the fee estimate is still loading.",
      coverAlt:
        "A reaction under a message and a Linky profile with the option to write it to an NFC tag",
      Body: EnglishBody,
    },
    cs: {
      title: "Linky 26.12.2 přináší reakce jedním tahem a zápis na NFC štítky",
      description:
        "Podržte zprávu a posuňte prst na reakci, nahrajte profil na NFC štítek a zaplaťte Lightning fakturu ještě před načtením odhadu poplatku.",
      coverAlt:
        "Reakce pod zprávou a profil v Linky s možností zápisu na NFC štítek",
      Body: CzechBody,
    },
  },
};
