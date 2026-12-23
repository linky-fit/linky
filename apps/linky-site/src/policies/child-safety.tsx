import { renderSitePage } from "../renderSitePage";
import { PolicyPage } from "./PolicyPage";

const copy = {
  en: {
    title: "Child Safety Policy",
    sections: [
      {
        title: "If a child is in danger",
        paragraphs: [
          "Call local emergency services immediately (112 in the EU). Report suspected abuse to the police. Do not wait for a reply from Linky.",
        ],
      },
      {
        title: "What Linky prohibits",
        paragraphs: [
          "Linky prohibits child sexual abuse and exploitation (CSAE) of anyone under 18. This includes grooming, sexual solicitation, sextortion, trafficking and paying for abuse. Never create, request, upload, store, share or link to child sexual abuse material (CSAM). These rules apply throughout Linky, including private messages, profiles, listings and payments.",
        ],
      },
      {
        title: "How to alert Linky",
        paragraphs: [
          "Use Feedback or the email below. Describe what happened, when and where. Include the public key or listing identifier if known. Do not download, screenshot, attach or forward abusive material. Leave out the child’s personal details.",
          "Block the person or hide the listing. The report button warns your contacts. To reach the Linky team, contact us directly.",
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
          "Ihned volej tísňovou linku (v EU 112). Podezření na zneužití oznam policii. Nečekej na odpověď od Linky.",
        ],
      },
      {
        title: "Co Linky zakazuje",
        paragraphs: [
          "Linky zakazuje sexuální zneužívání a vykořisťování osob mladších 18 let (CSAE). Patří sem navazování kontaktu za účelem zneužití, sexuální návrhy, sexuální vydírání, obchodování s dětmi i platby za zneužití. Materiály zachycující sexuální zneužívání dětí (CSAM) nikdy nevytvářej, nevyžaduj, nenahrávej, neuchovávej, nesdílej ani na ně neodkazuj. Pravidla platí v celé aplikaci včetně soukromých zpráv, profilů, inzerátů a plateb.",
        ],
      },
      {
        title: "Jak upozornit Linky",
        paragraphs: [
          "Použij Zpětnou vazbu nebo e-mail níže. Popiš, co se stalo, kdy a kde. Pokud znáš veřejný klíč nebo identifikátor inzerátu, uveď ho. Závadný materiál nestahuj, nefoť, nepřikládej ani nepřeposílej. Vynech osobní údaje dítěte.",
          "Danou osobu zablokuj nebo inzerát skryj. Tlačítkem pro nahlášení varuješ své kontakty. Týmu Linky napiš přímo.",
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
          "Ruf sofort den örtlichen Notruf (112 in der EU). Melde den Verdacht auf Missbrauch der Polizei. Warte nicht auf eine Antwort von Linky.",
        ],
      },
      {
        title: "Was Linky verbietet",
        paragraphs: [
          "Linky verbietet sexuellen Missbrauch und sexuelle Ausbeutung von Personen unter 18 Jahren (CSAE). Dazu gehören Grooming, sexuelle Aufforderungen, sexuelle Erpressung, Kinderhandel und Zahlungen für Missbrauch. Du darfst Darstellungen sexuellen Kindesmissbrauchs (CSAM) weder erstellen, anfordern, hochladen, speichern, teilen noch verlinken. Das gilt überall in Linky, auch für private Nachrichten, Profile, Inserate und Zahlungen.",
        ],
      },
      {
        title: "So informierst du Linky",
        paragraphs: [
          "Nutze Feedback oder die E-Mail-Adresse unten. Beschreibe, was wann und wo passiert ist. Gib, falls bekannt, den öffentlichen Schlüssel oder die Kennung des Inserats an. Lade das Material nicht herunter, mach keine Screenshots, füge es nicht bei und leite es nicht weiter. Lass persönliche Angaben zum Kind weg.",
          "Blockiere die Person oder blende das Inserat aus. Die Meldefunktion warnt deine Kontakte. Schreib dem Linky-Team direkt, um uns zu informieren.",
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
          "Ihneď volaj tiesňovú linku (v EÚ 112). Podozrenie zo zneužitia oznám polícii. Nečakaj na odpoveď od Linky.",
        ],
      },
      {
        title: "Čo Linky zakazuje",
        paragraphs: [
          "Linky zakazuje sexuálne zneužívanie a vykorisťovanie osôb mladších ako 18 rokov (CSAE). Patrí sem nadväzovanie kontaktu s cieľom zneužitia, sexuálne návrhy, sexuálne vydieranie, obchodovanie s deťmi aj platby za zneužitie. Materiály zachytávajúce sexuálne zneužívanie detí (CSAM) nikdy nevytváraj, nežiadaj, nenahrávaj, neuchovávaj, nezdieľaj ani na ne neodkazuj. Pravidlá platia v celej aplikácii vrátane súkromných správ, profilov, inzerátov a platieb.",
        ],
      },
      {
        title: "Ako upozorniť Linky",
        paragraphs: [
          "Použi Spätnú väzbu alebo e-mail nižšie. Opíš, čo sa stalo, kedy a kde. Ak poznáš verejný kľúč alebo identifikátor inzerátu, uveď ho. Závadný materiál nesťahuj, nefoť, neprikladaj ani nepreposielaj. Vynechaj osobné údaje dieťaťa.",
          "Danú osobu zablokuj alebo inzerát skry. Tlačidlom na nahlásenie varuješ svoje kontakty. Tímu Linky napíš priamo.",
        ],
      },
    ],
  },
};

renderSitePage(<PolicyPage copy={copy} />);
