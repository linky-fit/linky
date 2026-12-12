import type { Article } from "../../article";
import { linkyTeam } from "../../authors";

export const article: Article = {
  publishedOn: "2026-10-06",
  author: linkyTeam,
  cover: "/blog/linky-26-10-3/cover.jpg",
  translations: {
    en: {
      title: "Linky 26.10.3: share your profile with one link",
      description:
        "Every Linky user now has a profile page at linky.fit/p/…, and whoever opens it lands in a conversation with you. The release also brings Nostr login for websites, Keryx announcements to try out, and a few fixes.",
      coverAlt: "A Linky profile page on a phone",
      body: `
Linky 26.10.3 came out on October 5. The main thing in it is profile sharing, so most of this post is about that. The rest of the changes are further down.
## A link instead of an npub
Until now, if you wanted someone to add you in Linky, you sent them your npub or showed them a QR code. An npub is a long string of characters, and to someone who doesn't use Linky yet it means nothing.
Now every Linky user has a profile page. If you claimed a lightning address on linky.fit, your profile link ends with that name, like linky.fit/p/dave. Without a claimed name, the link uses your npub.
To share it, open the Profile tab and tap Share profile. Your phone's share sheet opens and you pick where to send the link. Desktop browsers that can't share copy it to the clipboard instead.
@demo profile-share | Dave sends his profile link to Mia from the Profile tab.
Signal, WhatsApp, Telegram and other chat apps turn the link into a preview with your name, picture and bio. The person sees who it's from before they tap anything.
## What the other person sees
The page shows your name and picture, your lightning address and status, the currencies you provide for proxy payments, and your bio. Below that is an Open in Linky button.
Open in Linky saves you as a contact and opens your conversation with "Hi 👋" already typed. They tap send and you hear back. That's the whole flow.
@demo profile-open | Mia opens the link, taps Open in Linky and says hi to Dave.
If they don't have a Linky account yet, the link waits while they create one or restore an old one, then opens the conversation. If you're already in their contacts, it opens the conversation you already have and doesn't add you a second time.
## The QR code holds the link too
The QR code on the Profile tab now contains your profile link. Point any phone camera at it and your profile page opens, so the person across the table doesn't need Linky to see who you are. The Linky scanner still reads it as a contact, and when you're already saved it finds the existing contact.
## Also in this release
- Log into websites with your Nostr identity. Scan or open a nostrconnect:// link and confirm.
- You can follow company announcements (Keryx) from Settings. This one is experimental and only shows up after you turn on experimental features.
- Messages from a contact you saved twice now stay in one conversation.
- Fixed profile editing with a custom identity, and the wallet buttons on small screens.
## Want features earlier? Try nightly
If you don't want to wait for a release, use nightly at [nightly.app.linky.fit](https://nightly.app.linky.fit). It deploys every change we merge to main and talks to the same production relays, mints and sync servers as the release.
Nightly shares accounts with the current release. Restore your recovery seed there and it joins your account as one more device. It lives on its own address, so it keeps its own local storage. Settings > Advanced shows which nightly version you're on.
Expect rough edges. When you hit one, tell us.
## Try it
Linky runs in the browser at [app.linky.fit](https://app.linky.fit), and it's also on Google Play and Zapstore. Send your profile link to someone who isn't on Linky yet and wait for their "Hi 👋".`,
    },
    cs: {
      title: "Linky 26.10.3: sdílejte profil jedním odkazem",
      description:
        "Každý uživatel Linky má teď profilovou stránku na linky.fit/p/… a kdo ji otevře, je o klepnutí od konverzace s vámi. K tomu přihlášení na weby přes Nostr, experimentální oznámení firem (Keryx) a pár oprav.",
      coverAlt: "Profilová stránka Linky na telefonu",
      body: `
Linky 26.10.3 vyšlo 5. října. Hlavní novinkou je sdílení profilu, a proto se mu věnuje většina článku. Ostatní změny najdete níž.
## Odkaz místo npubu
Když jste dosud chtěli, aby si vás někdo v Linky přidal, poslali jste mu npub nebo mu ukázali QR kód. Npub je dlouhý řetězec znaků a člověku, který Linky ještě nepoužívá, nic neřekne.
Teď má každý uživatel Linky svou profilovou stránku. Pokud máte na linky.fit vlastní lightning adresu, končí odkaz na profil jejím jménem, třeba linky.fit/p/dave. Bez vlastního jména je v odkazu váš npub.
Odkaz sdílíte v záložce Profil tlačítkem Sdílet profil. Otevře se systémová nabídka sdílení a vyberete, komu ho pošlete. Prohlížeče na počítači, které sdílet neumí, odkaz místo toho zkopírují do schránky.
@demo profile-share | Dave posílá Mii odkaz na svůj profil ze záložky Profil.
Signal, WhatsApp, Telegram a další chatovací aplikace z odkazu udělají náhled s vaším jménem, obrázkem a popisem. Příjemce tak ví, od koho zpráva je, ještě než na cokoli klepne.
## Co uvidí druhá strana
Na stránce je vaše jméno a obrázek, lightning adresa, status, měny, které nabízíte pro proxy platby, a popis. Pod tím je tlačítko Otevřít v Linky.
Otevřít v Linky vás uloží do kontaktů a otevře konverzaci, ve které už je napsané „Ahoj 👋“. Stačí odeslat a máte odpověď. Víc v tom není.
@demo profile-open | Mia otevře odkaz, klepne na Otevřít v Linky a pozdraví Davea.
Kdo ještě nemá účet v Linky, tomu odkaz počká, než si účet založí nebo obnoví, a pak konverzaci otevře. Pokud vás už v kontaktech má, otevře se stávající konverzace a druhý kontakt nevznikne.
## QR kód teď obsahuje taky odkaz
QR kód v záložce Profil teď obsahuje váš odkaz na profil. Stačí na něj namířit fotoaparát libovolného telefonu a otevře se profilová stránka, takže člověk naproti vám nepotřebuje Linky, aby viděl, kdo jste. Skener v Linky ho dál načte jako kontakt, a pokud vás už má uloženého, najde existující kontakt.
## Co je v této verzi dál
- Přihlášení na weby přes Nostr identitu: naskenujte nebo otevřete odkaz nostrconnect:// a potvrďte.
- Z Nastavení můžete odebírat oznámení firem (Keryx). Funkce je experimentální a objeví se, až zapnete experimentální funkce.
- Zprávy od kontaktu, kterého máte uloženého dvakrát, zůstávají v jedné konverzaci.
- Opravili jsme úpravu profilu s vlastní identitou a tlačítka peněženky na malých displejích.
## Novinky dřív? Zkuste nightly
Pokud nechcete čekat na vydání, používejte nightly na [nightly.app.linky.fit](https://nightly.app.linky.fit). Nasazuje se po každé změně, kterou začleníme do main, a běží proti stejným produkčním relayům, mintům a synchronizačním serverům jako vydaná verze.
Nightly sdílí účty s aktuálním vydáním. Obnovte v ní účet ze svých hlavních klíčů a připojí se jako další zařízení. Běží na vlastní adrese, takže má i vlastní lokální úložiště. Verzi nightly najdete v Nastavení > Pokročilé.
Počítejte s tím, že tu a tam něco drhne. Když na to narazíte, dejte nám vědět.
## Vyzkoušejte to
Linky běží v prohlížeči na [app.linky.fit](https://app.linky.fit) a najdete ho i na Google Play a Zapstore. Pošlete odkaz na profil někomu, kdo Linky ještě nemá, a počkejte na jeho „Ahoj 👋“.`,
    },
  },
};
