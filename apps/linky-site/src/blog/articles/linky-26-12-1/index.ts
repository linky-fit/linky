import type { Article } from "../../article";
import { dejv } from "../../authors";
import { Body as CzechBody } from "./cs";
import { Body as EnglishBody } from "./en";
import { cover } from "./media";

export const article: Article = {
  publishedOn: "2026-12-01",
  author: dejv,
  cover,
  translations: {
    en: {
      title:
        "Linky 26.12.1: capped Lightning fees, fallback mints and tidier conversations",
      description:
        "Confirmed Lightning payments never cost more than the quoted fee, an unresponsive mint no longer blocks you, and conversations keep your unsent drafts where you typed them.",
      coverAlt:
        "Two Linky screens: Wallet showing a settled 15,000 sat Lightning payment banner, and a conversation after jumping to the latest message and sending a saved draft",
      Body: EnglishBody,
    },
    cs: {
      title:
        "Linky 26.12.1: zastropované Lightning poplatky, záložní minty a přehlednější konverzace",
      description:
        "Potvrzené Lightning platby nestojí víc než ukázaný poplatek, neodpovídající mint vás už nezablokuje a rozepsané zprávy zůstanou v konverzaci, kam patří.",
      coverAlt:
        "Dvě obrazovky Linky: Peněženka s bannerem o zaplacené Lightning platbě za 15 000 sat a konverzace po skoku na nejnovější zprávu a odeslání uloženého konceptu",
      Body: CzechBody,
    },
  },
};
