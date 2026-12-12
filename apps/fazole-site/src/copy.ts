import type { IconName } from "@linky-fit/ui";

export type StoryScreenKey = "amount" | "qr" | "paid";
export const SHOP_NAME = "Kavárna U Lípy";
export const APP_VERSION = "26.10.4";

export const dict = {
  navHome: "Fazole, úvod|Fazole, home",
  openApp: "Spustit|Start",
  language: "Jazyk|Language",
  langName: "Čeština|English",
  heroBefore: "Terminál, který patří |A terminal that is ",
  heroAccent: "jen vám|yours alone",
  heroSub:
    "Zákazník naskenuje QR kód a zaplatí převodem rovnou na váš účet, nebo bitcoinem. Bez smlouvy, bez registrace a bez terminálu. Stačí telefon.|The customer scans a QR code and pays by bank transfer straight to your account, or in bitcoin. No contract, no sign-up, no terminal. A phone is enough.",
  ptEasy: "Snadné|Easy",
  ptFree: "Zdarma|Free",
  ptYours: "Vaše|Yours",
  tryIt: "Vyzkoušejte|Try it",
  stageBank: "Bankovní převod|Bank transfer",
  storiesTitle: "Fazole vám vyroste na míru|Fazole grows to fit you",
  s1Role: "Truhlář|Carpenter",
  s1Quote: "Peníze okamžitě na účet.|Money straight to my account, at once.",
  s1Alt:
    "Truhlář u pracovního stolu ve své dílně|A carpenter at the bench in his workshop",
  s2Role: "Květinářství|Flower shop",
  s2Quote: "Když někdo nemá hotovost.|For when someone has no cash.",
  s2Alt:
    "Květinářka s kyticí ve svém obchodě|A florist holding a bouquet in her shop",
  s3Role: "Restaurace|Restaurant",
  s3Quote: "Šetříme na poplatcích.|We save on fees.",
  s3Alt: "Číšník nese tác s pitím|A waiter carrying a tray of drinks",
  photos: "Fotografie|Photos",
  stepsTitle: "Jak to funguje|How it works",
  st1Title: "Zadáte částku|Enter the amount",
  st1Body:
    "Naťukáte, kolik to dělá. Zákazník si může přidat spropitné.|Type what it comes to. The customer can add a tip.",
  st2Title: "Zákazník naskenuje a zaplatí|The customer scans and pays",
  st2Body:
    "Bankovní aplikací, nebo bitcoinovou peněženkou. Obojí z jednoho QR kódu.|With a banking app, or a bitcoin wallet. Both from one QR code.",
  st3Title: "Peníze dorazí na váš účet|The money lands in your account",
  st3Body:
    "Rovnou z banky zákazníka do té vaší, bez prostředníka. S účtem u MONETY se o zaplacení dozvíte okamžitě.|Straight from the customer's bank to yours, with nobody in between. With a MONETA account you learn of the payment at once.",
  whyTitle: "Vaše peníze, vaše data|Your money, your data",
  w1Title: "Data jsou jenom vaše|The data is yours alone",
  w1Body:
    "My o vás nic nevíme. Tržby i historie zůstávají ve vašem telefonu.|We know nothing about you. Takings and history stay on your phone.",
  w2Title:
    "Peníze jdou okamžitě přímo na váš účet|Money goes straight to your account, at once",
  w2Body:
    "Nikdo je cestou nedrží a na výplatu nečekáte.|Nobody holds it on the way and you never wait for a payout.",
  w3Title:
    "Začínáme, všechno je zdarma|We are starting out, everything is free",
  w3Body:
    "Bez paušálu a bez provize z plateb.|No monthly fee and no cut of your payments.",
  w4Title: "Proč přijímat i bitcoin?|Why take bitcoin too?",
  w4Body:
    "Je to další nástroj ochrany vašeho soukromí a úspor. Zároveň vám přivede pár nových zákazníků. Kurzové riziko nést nemusíte: místo bitcoinu můžete dostávat hotovost.|One more way to protect your privacy and savings. It also brings a few new customers. You need not carry the exchange risk: instead of bitcoin you can take cash.",
  closingTitle:
    "Začněte přijímat platby ještě dnes|Start taking payments today",
  closingBody:
    "Spustíte aplikaci, zadáte název obchodu a můžete začít.|Start the app, name your shop and you are ready.",
  contactTitle: "Napište nám|Write to us",
  contactBody:
    "Nechte nám e-mail nebo telefon a ozveme se.|Leave us an email or a phone number and we will get back to you.",
  contactChannel: "Jak se vám máme ozvat?|How should we reach you?",
  email: "E-mail|Email",
  phone: "Telefon|Phone",
  emailLabel: "Váš e-mail|Your email",
  phoneLabel: "Vaše telefonní číslo|Your phone number",
  emailInvalid: "Zadejte platný e-mail.|Enter a valid email.",
  phoneInvalid: "Zadejte telefonní číslo.|Enter a phone number.",
  message: "Zpráva|Message",
  messagePh:
    "Na co se chcete zeptat nebo co chystáte?|What would you like to ask, or what are you planning?",
  contactSubmit: "Ozvěte se mi|Get in touch",
  sentTitle: "Díky, máme to.|Thanks, we have it.",
  sentBody: "Brzy se vám ozveme.|We will be in touch soon.",
  contactFailed:
    "Zprávu se nepodařilo odeslat. Zkuste to znovu.|The message could not be sent. Please try again.",
  privacy:
    "Vaše údaje použijeme jen k tomu, abychom se vám ozvali.|We use your details only to get back to you.",
  tagline:
    "Platební terminál pro české obchodníky.|A payment terminal for Czech merchants.",
  nav: "Hlavní sekce|Main sections",
  terminal: "Terminál|Terminal",
  history: "Historie|History",
  wallet: "Peněženka|Wallet",
  settings: "Nastavení|Settings",
  back: "Zpět|Back",
  close: "Zavřít|Close",
  done: "Hotovo|Done",
  czk: "Kč|CZK",
  amount: "Částka|Amount",
  clear: "Vymazat|Clear",
  del: "Smazat|Delete",
  confirm: "Potvrdit|Confirm",
  tipTitle: "Chcete přidat spropitné?|Would you like to add a tip?",
  noTip: "Bez spropitného|No tip",
  payment: "Platba|Payment",
  method: "Způsob platby|Payment method",
  bank: "Banka|Bank",
  bankQr: "QR kód pro platbu {0} z banky|QR code to pay {0} by bank",
  btcQr: "QR kód pro platbu {0} bitcoinem|QR code to pay {0} in bitcoin",
  vs: "Variabilní symbol|Variable symbol",
  account: "Účet|Account",
  recipient: "Příjemce|Recipient",
  paid: "Zaplaceno|Paid",
  cancelPay: "Zrušit platbu|Cancel payment",
  paidFrom: "Od: {0}|From: {0}",
  copyLink: "Kopírovat odkaz|Copy link",
  copied: "Odkaz zkopírován|Link copied",
  waiting: "Čekám na platbu…|Waiting for payment…",
  inBtc: "V bitcoinu|In bitcoin",
  pending: "Čeká|Pending",
  cancelled: "Zrušeno|Cancelled",
  today: "Dnes|Today",
  yesterday: "Včera|Yesterday",
  received: "Přijato {0}|Received {0}",
  tipped: "z toho spropitné {0}|incl. {0} tip",
  tip: "Spropitné|Tip",
  qrShown: "QR kód|QR code",
  detail: "Detail platby|Payment detail",
  created: "Vytvořeno|Created",
  showQr: "Zobrazit QR kód|Show QR code",
  switchUnit: "Přepnout mezi Kč a sat|Switch between CZK and sat",
  withdraw: "Vybrat|Withdraw",
  cash: "Hotovost|Cash",
  contact: "Kontakt|Contact",
  continue: "Pokračovat|Continue",
  cashReq: "Žádost o směnu odeslána.|Exchange request sent.",
  wTitle: "Vybrat z peněženky|Withdraw from wallet",
  wLinky: "Poslat do Linky|Send to Linky",
  wLinkyLabel: "Profil v Linky|Linky profile",
  wLnLabel: "Lightning adresa nebo faktura|Lightning address or invoice",
  send: "Odeslat|Send",
  wSent: "{0} sat odešlo z peněženky.|{0} sat left the wallet.",
  wLinkySent:
    "{0} sat dorazí do chatu v Linky.|{0} sat will arrive in the Linky chat.",
  offerTips: "Nabízet spropitné|Offer tips",
  btcQrLabel: "Bitcoinový QR kód|Bitcoin QR code",
  universal: "Univerzální|Universal",
  mint: "Mincovna|Mint",
  support: "Kontaktovat podporu|Contact support",
  seed: "Záložní fráze|Recovery seed",
  reset: "Resetovat toto zařízení|Reset this device",
  seedDesc:
    "Záložní fráze je jediná záloha obchodu, jeho historie i peněženky. Uložte si ji do správce hesel, nebo ji zkopírujte na bezpečné místo.|The recovery seed is the only backup of the shop, its history and its wallet. Save it to a password manager or copy it somewhere safe.",
  seedWarn:
    "Frázi nikomu neukazujte. Kdo ji zná, má přístup k obchodu.|Show the seed to nobody. Whoever knows it has access to the shop.",
  show: "Zobrazit|Show",
  hide: "Skrýt|Hide",
  seedNote:
    "V ukázce jsou to vymyšlená slova.|In the demo these are made-up words.",
  lblTerminal: "Živé demo terminálu|Live terminal demo",
  lblAmount: "Terminál se zadanou částkou|Terminal with an amount entered",
  lblQr: "QR kód k zaplacení|QR code to pay",
  lblPaid: "Terminál s přijatou platbou|Terminal with a payment received",
} as const;

export type CopyKey = keyof typeof dict;
export type Translate = (key: CopyKey, arg?: string) => string;

export const HERO_POINTS = [
  ["Smartphone", "ptEasy"],
  ["Coins", "ptFree"],
  ["KeyRound", "ptYours"],
] as const satisfies readonly (readonly [IconName, CopyKey])[];
export const STORIES = [
  ["s1Role", "s1Quote", "/stories/truhlar.jpg", "s1Alt"],
  ["s2Role", "s2Quote", "/stories/kvetinarstvi.jpg", "s2Alt"],
  ["s3Role", "s3Quote", "/stories/restaurace.jpg", "s3Alt"],
] as const;
export const STEPS = [
  ["st1Title", "st1Body", "amount", "lblAmount"],
  ["st2Title", "st2Body", "qr", "lblQr"],
  ["st3Title", "st3Body", "paid", "lblPaid"],
] as const;
export const WHY_POINTS = [
  ["KeyRound", "w1Title", "w1Body"],
  ["Landmark", "w2Title", "w2Body"],
  ["Coins", "w3Title", "w3Body"],
  ["Bitcoin", "w4Title", "w4Body"],
] as const satisfies readonly (readonly [IconName, CopyKey, CopyKey])[];
export const CREDITS = [
  [
    "Jorge Royan",
    "CC BY-SA 3.0",
    "https://commons.wikimedia.org/wiki/File:Paris_-_Carpenter_workshop_-_4980.jpg",
  ],
  [
    "direct2Florist",
    "CC BY 2.0",
    "https://commons.wikimedia.org/wiki/File:Florist_working_in_flower_shop.jpg",
  ],
  [
    "Florian Plag",
    "CC BY 2.0",
    "https://commons.wikimedia.org/wiki/File:Waiter_in_a_restaurant,_Paris_2011.jpg",
  ],
] as const;
