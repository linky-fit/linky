import type { Article } from "../../article";
import { dejv } from "../../authors";

export const article: Article = {
  publishedOn: "2026-11-04",
  author: dejv,
  cover: "/blog/linky-26-10-11/cover.jpg",
  translations: {
    en: {
      title: "Linky 26.10.11: cash, goods and services among friends",
      description:
        "Proxy payments became Collaboration: bank transfers paid by a friend, cash, and goods and services, shared only with contacts who saved you too. The scanner now sits top right on every main tab.",
      coverAlt:
        "Two Linky screens: the Cash page with Looking for cash chosen, and Goods and services with the contacts' listings",
      body: `
Linky started with chats and payments between friends. With proxy payments your friends could already pay a bank transfer for you and take sats in return. This release goes further: the {{Proxy payments}} tab in the bottom bar is now {{Collaboration}}, and it holds three ways to help each other for bitcoin.
- {{Bank transfer}}: a friend pays a bank transfer for you and you send them sats. Proxy payments work the same as before, they just moved one level down.
- {{Cash}}: tell your contacts whether you have cash to spare or need some.
- {{Goods and services}}: offer what you make or do, see what your contacts offer and what they look for.
Each tile counts what your contacts have going on there: how many of them pay bank transfers, how many exchange cash and how many listings they have.
## Cash
The best way to get bitcoin is still straight from a friend, for cash. The hard part is knowing who has cash on them and who is looking for it. On the Cash page you pick {{Offering cash}}, {{Nothing now}} or {{Looking for cash}}. Below it you see which of your contacts offer cash and which look for it.
Your choice also rides on the beacon. With the beacon on, contacts around you see that you buy or sell bitcoin, at the top of Contacts and in your conversation. Since 26.10.10 the beacon is available to everyone, no experimental switch needed.
## Goods and services
Eggs from the garden, sourdough, babysitting, help with moving. Many of us already trade like this with friends; now it has a place in Linky. Tap the plus button, choose {{Offering}} or {{Looking for}}, write a title, a price and a unit such as "per hour" or "per kg", and add it.
You set the price in the unit you have on, sats included, and tapping the unit next to the price switches it. Your contacts see the price in their own unit. When it was converted from another currency, it carries a tilde. Tap a contact's listing and you're in your chat with them.
@row
@demo cash-intent | Dave needs cash for a trip. He says he's looking for cash and sees that Tomas and Lena offer it.
@demo listings | Dave browses what his contacts offer and want, then offers bike repairs for 10,000 sat per hour.
@end
## Only between people who saved each other
Your cash choice and your listings reach only the contacts who saved you too. Linky publishes them to Nostr encrypted, so that only your contacts can open them. A stranger who finds your npub reads nothing, and there is no public catalogue: everyone sees only what their own contacts offer.
## The scanner is always top right
Every main tab now has the scanner in the same top-right corner. On Profile and Contacts it reads a contact's QR code, on Wallet, Collaboration and Settings it reads payments too. What used to sit there moved to the left: the pencil on Profile, the search on Contacts and unfinished on-chain transfers on Wallet.
## Also in this release
- Sending from a wallet with a long history is fast again. A sent payment shows up right away, without waiting for its bookkeeping.
## Want features earlier? Try nightly
If you don't want to wait for a release, use nightly at [nightly.app.linky.fit](https://nightly.app.linky.fit). It deploys every change we merge to main and talks to the same production relays, mints and sync servers as the release. Everything in this post ran there first.
Expect rough edges. When you hit one, tell us.`,
    },
    cs: {
      title: "Linky 26.10.11: hotovost, zboží a služby mezi přáteli",
      description:
        "Z Proxy plateb je Spolupráce: platební převody za kamaráda, hotovost a zboží a služby, které vidí jen kontakty, které si uložily i vás. Skener je teď vpravo nahoře na každé hlavní záložce.",
      coverAlt:
        "Dvě obrazovky Linky: stránka Hotovost se zvolenou poptávkou a Zboží a služby s nabídkami kontaktů",
      body: `
Linky začalo chaty a platbami mezi přáteli. Díky proxy platbám vám kamarádi už mohli zaplatit bankovní převod a vzít si za to saty. Tahle verze jde dál: ze záložky {{Proxy platby}} v dolní liště je {{Spolupráce}} a najdete v ní tři způsoby, jak si za bitcoin navzájem pomáhat.
- {{Platební převod}}: kamarád za vás zaplatí bankovní převod a vy mu pošlete saty. Proxy platby fungují stejně jako dřív, jen se posunuly o úroveň níž.
- {{Hotovost}}: dejte kontaktům vědět, jestli máte hotovost navíc, nebo ji sháníte.
- {{Zboží a služby}}: nabídněte, co vyrábíte nebo umíte, a podívejte se, co nabízejí a hledají vaše kontakty.
Každá dlaždice ukazuje, co se v ní u vašich kontaktů děje: kolik jich platí převody, kolik směňuje hotovost a kolik mají nabídek.
## Hotovost
Bitcoin je pořád nejlepší získat přímo od kamaráda za hotovost. Těžké je vědět, kdo má hotovost u sebe a kdo ji shání. Na stránce Hotovost zvolíte {{Nabízím hotovost}}, {{Teď nic}} nebo {{Poptávám hotovost}}. Pod tím vidíte, kdo z vašich kontaktů hotovost nabízí a kdo ji poptává.
Vaši volbu vysílá i maják. Když ho máte zapnutý, kontakty v okolí uvidí nahoře v Kontaktech a ve vaší konverzaci, že bitcoin kupujete nebo prodáváte. Od verze 26.10.10 je maják dostupný všem a nepotřebuje zapnuté experimentální funkce.
## Zboží a služby
Vajíčka ze zahrady, kváskový chleba, hlídání dětí, pomoc se stěhováním. Spousta z nás takhle s kamarády obchoduje už teď, a teď na to má místo i Linky. Klepněte na plus, zvolte {{Nabízím}} nebo {{Hledám}}, napište název, cenu a jednotku, třeba „za hodinu“ nebo „za kg“, a přidejte.
Cenu zadáváte v jednotce, kterou máte zapnutou, saty nevyjímaje, a klepnutím na jednotku vedle ceny ji přepnete. Kontakty vidí cenu ve své vlastní jednotce. Když je přepočtená z jiné měny, má před sebou vlnovku. Klepnutím na nabídku kontaktu se dostanete do chatu s ním.
@row
@demo cash-intent | Dave potřebuje hotovost na cestu. Zvolí, že ji poptává, a vidí, že Tomas a Lena ji nabízejí.
@demo listings | Dave projde, co jeho kontakty nabízejí a hledají, a pak nabídne opravu kol za 10 000 sat na hodinu.
@end
## Jen mezi těmi, kdo si uložili jeden druhého
Vaše volba u hotovosti i vaše nabídky se dostanou jen ke kontaktům, které si uložily i vás. Linky je zveřejňuje na Nostru zašifrované tak, aby je otevřely jen vaše kontakty. Cizí člověk, který zná váš npub, nepřečte nic, a žádný veřejný katalog neexistuje: každý vidí jen to, co nabízejí jeho vlastní kontakty.
## Skener je vždycky vpravo nahoře
Každá hlavní záložka má teď skener ve stejném pravém horním rohu. V Profilu a Kontaktech načte QR kód kontaktu, v Peněžence, Spolupráci a Nastavení i platby. Co tam bylo dřív, se přesunulo doleva: tužka v Profilu, hledání v Kontaktech a nedokončené on-chain převody v Peněžence.
## Dál v této verzi
- Odeslání z peněženky s dlouhou historií je zase rychlé. Odeslaná platba se ukáže hned, bez čekání na účetnictví kolem ní.
## Chcete novinky dřív? Zkuste nightly
Pokud nechcete čekat na release, používejte nightly na [nightly.app.linky.fit](https://nightly.app.linky.fit). Nasazuje se tam každá změna, kterou sloučíme do mainu, a běží na stejných produkčních relayích, mintech a sync serverech jako release. Všechno z tohoto článku tam běželo jako první.
Počítejte s tím, že občas něco drhne. Když na to narazíte, dejte nám vědět.`,
    },
  },
};
