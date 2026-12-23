import { renderSitePage } from "../renderSitePage";
import { PolicyPage } from "./PolicyPage";

const copy = {
  en: {
    title: "Child Safety Policy",
    sections: [
      {
        title: "If a child is in danger",
        paragraphs: [
          "Call emergency services now (112 in the EU). Report suspected abuse to the police.",
        ],
      },
      {
        title: "What Linky prohibits",
        paragraphs: [
          "Linky bans child sexual abuse and exploitation (CSAE) of anyone under 18, including grooming, sextortion and trafficking. This applies everywhere, including chats and payments.",
          "Never create, request, store, upload, share or link to child sexual abuse material (CSAM).",
        ],
      },
      {
        title: "How to alert Linky",
        paragraphs: [
          "The report button warns your contacts. It doesn’t alert Linky. Use Feedback or email us below.",
          "Tell us what happened, where and when. Leave out the child’s personal details. Never download, screenshot or forward abusive material.",
        ],
      },
    ],
  },
  cs: {
    title: "Bezpečnost dětí",
    sections: [
      {
        title: "Když je dítě v nebezpečí",
        paragraphs: [
          "Ihned volej tísňovou linku (v EU 112). Podezření na zneužití oznam policii.",
        ],
      },
      {
        title: "Co Linky zakazuje",
        paragraphs: [
          "Linky zakazuje sexuální zneužívání a vykořisťování dětí do 18 let (CSAE), včetně groomingu, sexuálního vydírání a obchodování s dětmi. Zákaz platí všude, i ve zprávách a platbách.",
          "Materiály zachycující sexuální zneužívání dětí (CSAM) nikdy nevytvářej, nevyžaduj, neukládej, nenahrávej, nesdílej ani na ně neodkazuj.",
        ],
      },
      {
        title: "Jak upozornit Linky",
        paragraphs: [
          "Tlačítko pro nahlášení varuje tvé kontakty. Tým Linky nahlášení nedostane. Týmu Linky napiš přes Zpětnou vazbu nebo na e-mail níže.",
          "Popiš, co se stalo, kde a kdy. Vynech osobní údaje dítěte. Materiály nestahuj, nepřeposílej ani nepořizuj snímky obrazovky.",
        ],
      },
    ],
  },
  de: {
    title: "Kinderschutz",
    sections: [
      {
        title: "Wenn ein Kind in Gefahr ist",
        paragraphs: [
          "Ruf sofort den Notruf (112 in der EU). Melde den Verdacht auf Missbrauch der Polizei.",
        ],
      },
      {
        title: "Was Linky verbietet",
        paragraphs: [
          "Linky verbietet sexuellen Missbrauch und sexuelle Ausbeutung von Kindern und Jugendlichen unter 18 Jahren (CSAE), einschließlich Grooming, sexueller Erpressung und Kinderhandel. Das gilt überall, auch in Chats und bei Zahlungen.",
          "Du darfst Darstellungen sexuellen Kindesmissbrauchs (CSAM) weder erstellen noch anfordern, speichern, hochladen, teilen oder verlinken.",
        ],
      },
      {
        title: "So informierst du Linky",
        paragraphs: [
          "Die Meldefunktion warnt deine Kontakte. Das Linky-Team erhält keine Meldung. Du erreichst Linky über Feedback oder die E-Mail-Adresse unten.",
          "Beschreibe, was wann und wo passiert ist. Lass persönliche Angaben zum Kind weg. Lade das Material niemals herunter, mach keine Screenshots und leite es nicht weiter.",
        ],
      },
    ],
  },
  sk: {
    title: "Bezpečnosť detí",
    sections: [
      {
        title: "Keď je dieťa v nebezpečenstve",
        paragraphs: [
          "Ihneď volaj tiesňovú linku (v EÚ 112). Podozrenie zo zneužitia oznám polícii.",
        ],
      },
      {
        title: "Čo Linky zakazuje",
        paragraphs: [
          "Linky zakazuje sexuálne zneužívanie a vykorisťovanie detí do 18 rokov (CSAE) vrátane groomingu, sexuálneho vydierania a obchodovania s deťmi. Zákaz platí všade, aj v správach a pri platbách.",
          "Materiály zobrazujúce sexuálne zneužívanie detí (CSAM) nikdy nevytváraj, nežiadaj, neukladaj, nenahrávaj, nezdieľaj ani na ne neodkazuj.",
        ],
      },
      {
        title: "Ako upozorniť Linky",
        paragraphs: [
          "Tlačidlo na nahlásenie varuje tvoje kontakty. Tím Linky nahlásenie nedostane. Tímu Linky napíš cez Spätnú väzbu alebo na e-mail nižšie.",
          "Opíš, čo sa stalo, kde a kedy. Vynechaj osobné údaje dieťaťa. Materiály nesťahuj, nepreposielaj ani nerob snímky obrazovky.",
        ],
      },
    ],
  },
};

renderSitePage(<PolicyPage copy={copy} />);
