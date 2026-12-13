import type { Article } from "../../article";
import { dejv } from "../../authors";

export const article: Article = {
  publishedOn: "2026-10-12",
  author: dejv,
  cover: "/blog/linky-26-10-4/cover.jpg",
  translations: {
    en: {
      title: "Linky 26.10.5: tidy up your chats and contacts",
      description:
        "Delete a message for both sides, react with any emoji, delete and block contacts. The release also brings notifications on Android phones without Google, restoring an account with one paste and a Nostr identity page.",
      coverAlt:
        "Three Linky screens: the emoji list in a chat, a contact deleted with Block offered, and the restore screen filled with words",
      body: `
## Delete a message for both sides
Until now you could only edit a message after sending it. Now you can delete it too. Long-press it or tap the three dots to open its menu, and pick Delete. The text and its reactions disappear on both phones, and both of you keep a "Message deleted" placeholder in its place. It works the same way as in Signal.
## React with any emoji
The reaction row isn't limited to six emojis anymore. You can pick any emoji from the full list.
@demo message-actions | Dave meant to send a message to his mom, but sent it to Mia. No problem, he just deletes it!
## Delete and block contacts
Instead of archiving a contact, you can now remove it from Linky. Just tap the trash icon in the top bar. The conversation disappears, and if that person writes to you again, the contact comes back with the whole history.
You can also block spam in Linky. A blocked profile can't write to you, and nothing they send gets stored or shown.
@demo contact-block | Dave deletes a contact who keeps sending him spam, blocks him from the toast and finds him under Settings > Blocked.
You can unblock blocked contacts in Settings. Blocks sync between your devices automatically.
## Notifications on Android without Google
The Android app delivered notifications through Firebase, which needs Google Play Services. On GrapheneOS and other phones without them, turning notifications on simply failed. That also meant no proxy payments on those phones, because proxy payments need notifications.
Where Play Services are missing, Linky now uses UnifiedPush. Install a UnifiedPush app such as [ntfy](https://ntfy.sh), then turn on Notifications in Settings. If no such app is installed, Linky tells you to get one. Phones with Play Services keep working as before.
## Restore with one paste
A nicer way to restore your account from SLIP-39. It's mostly a cosmetic change, but it can come in handy. You can of course still paste the seed from your device's clipboard.
@demo restore-paste | Dave restores his account on a new phone by pasting his backup.
If you know your recovery seed by heart (OK, wow 😅), or type it by hand for some other reason, Linky now completes the words for you from the SLIP-39 word list.
## Replay the tutorial
Settings has a new Tutorial page. It lists the getting-started steps, and you can replay any of them, even the ones you've already done. Handy when you forget where something is, or when you show Linky to a friend.
@demo tutorial-replay | Dave opens Settings > Tutorial and replays how to pay a contact.
## Also in this release
- Settings has a new Nostr identity page under Security. It shows the identity you use, with its profile, lightning address and npub, and copies the npub or nsec. A custom identity you pasted stays attached to the device, so you can switch between it and the one created in Linky.
- The ₿ unit now shows bitcoin, like 0.00123456 ₿, instead of sats with a bitcoin sign. The keypad takes up to eight decimal places. Decimals on the keypad are on by default. You can turn them off in Settings > Units.
- Tap a token in a chat to switch the unit it's shown in, the same way you tap the wallet balance.
- Add contact starts with a Scan contact QR button. A lightning address you type can be saved right away, and you can paste a linky.fit/p/ profile link into the search.
- Share profile opens a sheet where you copy your profile link or npub, or open your phone's share menu. The QR code on the Profile tab holds your plain npub again, so other Nostr apps can read it.
- Linky can receive P2PK Cashu tokens locked to your npub. Before, it failed them.
- The Android app gets web updates without waiting for a Google Play release. It downloads a signed update and switches to it on the next fresh start or when you tap the update banner, never in the middle of a payment.
- Linky no longer deletes old messages on its own. Before, it trimmed long histories on every device.
- A proxy payment offer shows whether the bank transfer is in CZK, EUR or BRL, right next to the amount.
- In the Android and iOS apps the status bar stays readable in light mode, and an open chat redraws less, which long conversations notice.
- The Android app now needs Android 7.0 or newer.
## Want features earlier? Try nightly
If you don't want to wait for a release, use nightly at [nightly.app.linky.fit](https://nightly.app.linky.fit). It deploys every change we merge to main and talks to the same production relays, mints and sync servers as the release. Everything in this post ran there first.
Expect rough edges. When you hit one, tell us.`,
    },
    cs: {
      title: "Linky 26.10.5: úklid v chatech a kontaktech",
      description:
        "Smazání zprávy u obou stran, reakce jakýmkoli emoji, mazání a blokování kontaktů. K tomu notifikace na Androidu bez Googlu, obnova účtu jedním vložením a stránka Nostr identita.",
      coverAlt:
        "Tři obrazovky Linky: seznam emoji v chatu, smazaný kontakt s nabídkou Blokovat a obnova účtu s vyplněnými slovy",
      body: `
## Smazání zprávy u obou stran
Odeslanou zprávu jste zatím mohli jen upravit, teď jde i smazat. Na long press nebo press na 3 tečky otevřete submenu a zvolte Smazat. Text i reakce zmizí na obou telefonech a oběma zůstane na jejím místě „Zpráva byla smazána“. Funguje to stejně jako třeba v Signalu.
## Reakce jakýmkoli emoji
Řádek s reakcemi nemá už jen šest emoji, ale lze vybrat z celého seznamu emoji.
@demo message-actions | Dave chtěl poslat zprávu mámě, ale poslal ji Mie. Nevadí, prostě ji smaže!
## Smazání a blokování kontaktů
Místo archivace lze kontakt z Linky odstranit. Stačí klepnout na ikonku koše v horní liště. Konverzace zmizí a v případě, že vám dotyčný znovu napíše, kontakt se vrátí s celou historií.
V Linky taky jde zablokovat spam. V takovém případě vám zablokovaný profil nebude moct napsat a nic se neuloží ani nezobrazí.
@demo contact-block | Dave smaže kontakt, který mu posílá spam, zablokuje ho z oznámení a najde ho v Nastavení na stránce Blokovaní.
Odblokovat zablokované kontakty jde v Nastavení. Blokace se automaticky synchronizuje mezi zařízeními.
## Notifikace na Androidu bez Googlu
Aplikace pro Android doručovala notifikace přes Firebase, a ten potřebuje Google Play Services. Na GrapheneOS a dalších telefonech bez nich zapnutí notifikací prostě selhalo. Na takových telefonech proto nešly ani proxy platby, protože ty notifikace potřebují.
Kde Play Services chybí, používá teď Linky UnifiedPush. Nainstalujte si UnifiedPush aplikaci, třeba [ntfy](https://ntfy.sh), a pak zapněte Notifikace v Nastavení. Když žádnou takovou aplikaci nemáte, Linky vám řekne, ať si ji nainstalujete. Na telefonech s Play Services se nic nemění.
## Obnova účtu jedním vložením
Hezčí obnova účtu ze SLIP-39. Spíš kosmetická změna, ale může být taky užitečná. Seed jde samozřejmě pořád vložit ze schránky zařízení.
@demo restore-paste | Dave obnoví účet na novém telefonu vložením zálohy.
Pokud si svůj recovery seed pamatujete nazpaměť (ok, woow 😅), nebo ho z jiného důvodu píšete ručně, Linky vám teď hezky doplňuje slova podle slovníku SLIP-39.
## Tutoriál kdykoli znovu
V Nastavení přibyla stránka Tutoriál. Najdete na ní kroky Začínáme a kterýkoli z nich si můžete projít znovu, i když už ho máte hotový. Hodí se, když zapomenete, kde něco je, nebo když ukazujete Linky kamarádovi.
@demo tutorial-replay | Dave si v Nastavení na stránce Tutoriál znovu projde, jak zaplatit kontaktu.
## Co je v této verzi dál
- V Nastavení v části Zabezpečení je nová stránka Nostr identita. Ukazuje identitu, kterou používáte, s profilem, lightning adresou a npubem a zkopíruje npub nebo nsec. Vlastní identita, kterou jste vložili, zůstane k zařízení připojená, takže mezi ní a identitou vytvořenou v Linky můžete přepínat.
- Jednotka ₿ teď ukazuje bitcoiny, třeba 0,00123456 ₿, místo satů se symbolem bitcoinu. Klávesnice v ní přijme až osm desetinných míst. Desetinná místa na klávesnici jsou zapnutá ve výchozím stavu, vypnout je jde v Nastavení v Jednotkách.
- Klepnutím na token v chatu přepnete jednotku, ve které se ukazuje, stejně jako u zůstatku v peněžence.
- Přidat kontakt začíná tlačítkem Načíst QR kontaktu. Zapsanou lightning adresu jde uložit hned a do hledání můžete vložit odkaz na profil linky.fit/p/.
- Sdílet profil otevře nabídku, kde zkopírujete odkaz na profil nebo npub, nebo otevřete sdílení telefonu. QR kód v záložce Profil zase obsahuje jen váš npub, takže ho přečtou i jiné Nostr aplikace.
- Linky umí přijmout P2PK Cashu tokeny uzamčené na váš npub. Dřív je odmítalo.
- Aplikace pro Android dostává webové aktualizace, aniž by čekala na vydání v Google Play. Stáhne podepsanou aktualizaci a přepne na ni při dalším čistém spuštění nebo po klepnutí na lištu s aktualizací, nikdy uprostřed platby.
- Linky už samo nemaže staré zprávy. Dřív dlouhé historie zkracovalo na všech zařízeních.
- Nabídka proxy platby ukazuje hned vedle částky, jestli je bankovní převod v CZK, EUR nebo BRL.
- V aplikaci pro Android a iOS zůstává stavový řádek čitelný i ve světlém režimu a otevřený chat se méně překresluje, což poznáte v dlouhých konverzacích.
- Aplikace pro Android teď vyžaduje Android 7.0 nebo novější.
## Novinky dřív? Zkuste nightly
Pokud nechcete čekat na vydání, používejte nightly na [nightly.app.linky.fit](https://nightly.app.linky.fit). Nasazuje se po každé změně, kterou začleníme do main, a běží proti stejným produkčním relayům, mintům a synchronizačním serverům jako vydaná verze. Všechno z tohoto článku tam běželo jako první.
Počítejte s tím, že tu a tam něco drhne. Když na to narazíte, dejte nám vědět.`,
    },
  },
};
