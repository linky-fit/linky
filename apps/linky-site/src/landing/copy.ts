import type { SiteLocale } from "../sitePreferences";

export type CtaMode = "google-play" | "web" | "zapstore";
export const screens = [
  "cash-intent",
  "chat-jump",
  "chat-payment",
  "chat-request",
  "contact-block",
  "contacts",
  "lightning-confirm",
  "listings",
  "message-actions",
  "onchain-send",
  "profile-open",
  "profile-share",
  "proxy-offer",
  "recurring-list",
  "restore-paste",
  "slovak-language",
  "token-share",
  "tutorial-replay",
  "wallet",
] as const;
export type Screen = (typeof screens)[number];
export interface Feature {
  title: string;
  description: string;
  screen: Screen;
}

const featureScreens: readonly Screen[] = [
  "chat-payment",
  "chat-request",
  "proxy-offer",
  "cash-intent",
  "listings",
  "recurring-list",
];
const parse = (raw: string) => {
  const [head = "", ...feats] = raw.trim().split("\n");
  const v = head.split("|");
  const g = (i: number) => v[i] ?? "";
  return {
    showAllLabel: g(1),
    getAppTitle: g(2),
    title: g(3),
    titleAccent: g(4),
    subtitle: g(5),
    featuresTitle: g(6),
    ctaLabels: {
      "google-play": "Google Play",
      web: g(0),
      zapstore: "Zapstore",
    } satisfies Record<CtaMode, string>,
    features: feats.map((line, i): Feature => {
      const [title = "", description = ""] = line.split(" | ");
      return { title, description, screen: featureScreens[i] ?? "wallet" };
    }),
    tokenSection: {
      title: g(7),
      description: g(8),
      messenger: g(9),
      qrCode: g(10),
      nfcCard: g(11),
    },
    closingSectionDescription: g(12),
    closingImageAlt: g(13),
  };
};

export type LandingCopy = ReturnType<typeof parse>;
export type TokenSectionCopy = LandingCopy["tokenSection"];

export const copy: Record<SiteLocale, LandingCopy> = {
  cs: parse(`
Webová aplikace|Zobrazit vše|Stáhněte si aplikaci|Budujte svou bitcoinovou síť|bitcoinovou|Každou platbou vytváříte a posilujete vztahy s lidmi kolem sebe. S Linky posíláte bitcoin stejně jednoduše jako běžnou zprávu - svým blízkým i komukoliv dalšímu.|Funkce|Bitcoin i pro lidi bez Linky|Platbu můžete připravit i pro někoho, kdo ještě žádnou peněženku nemá. Linky mu ji pomůže jednoduše převzít.|Vložte ho do jakékoliv aplikace na zprávy|Ukažte QR kód|Nebo předejte NFC kartu|Nepotřebujete telefonní číslo, e-mail ani žádné doklady.|Ukázka soukromého používání aplikace Linky bez osobních údajů
Posílejte bitcoin stejně jako zprávu | Vyberete kontakt, zadáte částku a pošlete platbu stejně jakoukoliv zprávu.
Vyžádejte si platbu | Pošlete si žádost o zaplacení přímo v chatu a druhá strana ji může potvrdit jedním klepnutím.
Převod zaplatí kamarád. Vy mu pošlete bitcoin. | Naskenujte QR kód bankovního převodu. Nabídku dostane několik vašich přátel, kdo ji přijme první, převod zaplatí ze své banky a vy mu pošlete sats.
Směňte hotovost za bitcoin | Dejte přátelům vědět, že máte hotovost, nebo ji sháníte. Hned uvidíte, kdo z vašich kontaktů hotovost nabízí a kdo ji hledá, a směnu si s ním domluvíte v chatu.
Zboží a služby mezi kontakty | Vajíčka ze zahrady, kvásek nebo oprava kola. Žádný anonymní trh, jen lidé, které znáte: nabídku ukážete svým kontaktům, rozšíříte ji i na kamarády kamarádů, nebo ji zúžíte na jednu skupinu lidí.
Pravidelné platby | Posílejte kontaktu pevnou částku denně, týdně nebo měsíčně. Linky odešle každou platbu včas, dokud ji nepozastavíte.`),
  en: parse(`
Web app|Show all|Get the app|Build your bitcoin network|bitcoin|Every payment helps you grow and strengthen your network of people. With Linky, you send bitcoin as easily as a message - to friends, family, or anyone else.|Features|Bitcoin for people without Linky|You can prepare a payment for someone who does not have a wallet yet. Linky makes the handoff simple.|Paste it into any messenger|Show a QR code|Or hand over an NFC card|You don't need a phone number, email address, or any identity documents.|Preview of private Linky usage without personal information
Send bitcoin like a message | Pick a contact, enter an amount, and send money as naturally as sending a chat message.
Request a payment | Send a payment request directly in the chat so the other person can settle it with a single tap.
A friend pays the transfer. You pay them in bitcoin. | Scan the QR code of a bank transfer. A few of your friends get the offer, the first to accept pays it from their bank, and you send them sats.
Swap cash for bitcoin | Let your friends know you have cash or need some. You see right away which contacts offer cash and which look for it, and agree on the swap in the chat.
Goods and services among contacts | Eggs from the garden, sourdough or a bike repair. No anonymous marketplace, only people you know: show a listing to your contacts, widen it to friends of friends, or narrow it to one group of people.
Recurring payments | Send a contact a fixed amount daily, weekly or monthly. Linky sends every payment on time until you pause it.`),
  de: parse(`
Web-App|Alle anzeigen|Hol dir die App|Baue dein Bitcoin-Netzwerk auf|Bitcoin-Netzwerk|Mit jeder Zahlung wächst dein Netzwerk und deine Beziehungen werden stärker. Mit Linky sendest du Bitcoin so einfach wie eine Nachricht – an Freunde, Familie oder alle anderen.|Funktionen|Bitcoin für Menschen ohne Linky|Du kannst eine Zahlung für jemanden vorbereiten, der noch keine Wallet hat. Linky macht die Übergabe einfach.|Füge ihn in einen beliebigen Messenger ein|Zeig einen QR-Code|Oder gib eine NFC-Karte weiter|Du brauchst weder Telefonnummer noch E-Mail-Adresse oder Ausweisdokumente.|Vorschau der privaten Linky-Nutzung ohne persönliche Daten
Sende Bitcoin wie eine Nachricht | Wähle einen Kontakt, gib einen Betrag ein und sende Geld so einfach wie eine Chatnachricht.
Fordere eine Zahlung an | Sende eine Zahlungsanforderung direkt im Chat, damit die andere Person sie mit einem Tippen begleichen kann.
Ein Freund zahlt die Überweisung. Du zahlst ihm in Bitcoin. | Scanne den QR-Code einer Banküberweisung. Ein paar deiner Freunde bekommen das Angebot, wer zuerst annimmt, zahlt sie von seinem Konto, und du schickst ihm Sats.
Tausche Bargeld gegen Bitcoin | Lass deine Freunde wissen, dass du Bargeld hast oder suchst. Du siehst sofort, welche Kontakte Bargeld anbieten und welche es suchen, und machst den Tausch im Chat aus.
Waren und Dienste unter Kontakten | Eier aus dem Garten, Sauerteigbrot oder eine Fahrradreparatur. Kein anonymer Marktplatz, nur Menschen, die du kennst: Zeig ein Angebot deinen Kontakten, erweitere es auf Freunde von Freunden oder beschränke es auf eine Gruppe.
Wiederkehrende Zahlungen | Sende einem Kontakt täglich, wöchentlich oder monatlich einen festen Betrag. Linky schickt jede Zahlung pünktlich, bis du sie pausierst.`),
  sk: parse(`
Webová aplikácia|Zobraziť všetko|Stiahnite si aplikáciu|Budujte svoju bitcoinovú sieť|bitcoinovú|Každou platbou vytvárate a posilňujete vzťahy s ľuďmi okolo seba. S Linky posielate bitcoin rovnako jednoducho ako bežnú správu - svojim blízkym aj komukoľvek ďalšiemu.|Funkcie|Bitcoin aj pre ľudí bez Linky|Platbu môžete pripraviť aj pre niekoho, kto ešte nemá žiadnu peňaženku. Linky mu ju pomôže jednoducho prevziať.|Vložte ho do akejkoľvek aplikácie na správy|Ukážte QR kód|Alebo odovzdajte NFC kartu|Nepotrebujete telefónne číslo, e-mail ani žiadne doklady.|Ukážka súkromného používania aplikácie Linky bez osobných údajov
Posielajte bitcoin rovnako ako správu | Vyberiete kontakt, zadáte sumu a pošlete platbu rovnako ako akúkoľvek správu.
Vyžiadajte si platbu | Pošlite žiadosť o zaplatenie priamo v chate a druhá strana ju môže potvrdiť jedným ťuknutím.
Prevod zaplatí kamarát. Vy mu pošlete bitcoin. | Naskenujte QR kód bankového prevodu. Ponuku dostane niekoľko vašich priateľov, kto ju prijme prvý, prevod zaplatí zo svojej banky a vy mu pošlete sats.
Zmeňte hotovosť za bitcoin | Dajte priateľom vedieť, že máte hotovosť alebo ju zháňate. Hneď uvidíte, kto z vašich kontaktov hotovosť ponúka a kto ju hľadá, a výmenu si s ním dohodnete v chate.
Tovar a služby medzi kontaktmi | Vajíčka zo záhrady, kvások alebo oprava bicykla. Žiadny anonymný trh, len ľudia, ktorých poznáte: ponuku ukážete svojim kontaktom, rozšírite ju aj na priateľov priateľov, alebo ju zúžite na jednu skupinu ľudí.
Pravidelné platby | Posielajte kontaktu pevnú sumu denne, týždenne alebo mesačne. Linky odošle každú platbu včas, kým ju nepozastavíte.`),
};
