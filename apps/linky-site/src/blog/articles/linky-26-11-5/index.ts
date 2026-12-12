import type { Article } from "../../article";
import { dejv } from "../../authors";

export const article: Article = {
  publishedOn: "2026-11-22",
  author: dejv,
  cover: "/blog/linky-26-11-5/cover.jpg",
  translations: {
    en: {
      title:
        "Linky 26.11.5: Slovak, non-stop on-chain transfers and faster payments",
      description:
        "Linky and the website now speak Slovak, on-chain transfers run non-stop with a block explorer link on sends, and busy wallets pay roughly twice as fast.",
      coverAlt:
        "Two Linky screens: the app switched to Slovak with an EUR balance, and a completed on-chain send showing its payout address and explorer link",
      body: `
Linky 26.11.5 is out. The app and website now speak Slovak, on-chain transfers run non-stop, and payments from long-used wallets are roughly twice as fast.
## Linky speaks Slovak
Until now, anyone opening Linky on a Slovak phone got English. In 26.11.5, both the app and linky.fit speak Slovak. A Slovak browser picks it automatically, or you can switch in {{Settings}} under {{Language}} by picking {{Slovenčina}}.
New Slovak accounts start with EUR as their display currency, format dates and numbers the Slovak way, and search emojis with Slovak words in reactions and after a colon in messages.
## On-chain transfers run non-stop
You can move bitcoin between Linky and an on-chain wallet anytime through {{Send to on-chain wallet}} and {{Receive from on-chain wallet}}. Until now the service was occasionally unavailable, which gave people a good reason to forget about it. It now runs non-stop. If you have been meaning to move sats to cold storage, or bring bitcoin from an on-chain wallet into Linky, give it a try.
On-chain sends are easier to follow too. The transfer screen shows your payout address and an {{Open address in browser}} button that opens it in the block explorer. Once the payout lands on chain, opening that link checks the blockchain and marks your transfer completed right away.
@row
@demo slovak-language | Switching Language to Slovenčina translates the whole app and formats amounts in EUR.
@demo onchain-send | Dave sends 100,000 sat to an on-chain wallet, opens the payout address in the explorer, and sees the transfer mark itself completed.
@end
## Faster payments and steadier sync
Your wallet should now feel noticeably faster even when it holds a lot of Cashu tokens. Payments from a heavily used wallet run roughly twice as fast as before.
Syncing across devices is steadier too. Messages, contacts, listings and payment history stay aligned across your phone and computer without you touching a setting. Your existing data moves over on its own the first time you open 26.11.5. If you run Linky on more than one device, update all of them so they stay in sync.
## Also fixed in this release
- A pending Lightning payment flips to paid seconds after it settles, without restarting the app.
- Received tokens show as received instead of flashing as invalid.
- Messages sent right after one another keep the order you sent them in.
- Payment history shows the full fee on Lightning payments and marks a payment request paid as soon as the full amount arrives.
- Searching for a contact by a verified address hides impostor profiles that claim the same address.
## Want features earlier? Try nightly
If you don't want to wait for a release, use nightly at [nightly.app.linky.fit](https://nightly.app.linky.fit). It deploys every change we merge to main and talks to the same production relays, mints and sync servers as the release. Everything in this post ran there first.
Expect rough edges. When you hit one, tell us.`,
    },
    cs: {
      title:
        "Linky 26.11.5: slovenština, on-chain převody non-stop a rychlejší platby",
      description:
        "Linky i web teď mluví slovensky, on-chain převody běží non-stop s odkazem do prohlížeče blockchainu a dlouho používané peněženky platí zhruba dvakrát rychleji.",
      coverAlt:
        "Dvě obrazovky Linky: aplikace přepnutá do slovenštiny se zůstatkem v eurech a dokončené on-chain odeslání s cílovou adresou a odkazem do prohlížeče",
      body: `
Vyšel Linky 26.11.5. Aplikace i web teď mluví slovensky, on-chain převody běží non-stop a platby z dlouho používaných peněženek jsou zhruba dvakrát rychlejší.
## Linky mluví slovensky
Kdo doteď otevřel Linky na slovenském telefonu, dostal angličtinu. Od verze 26.11.5 mluví slovensky celá aplikace i web linky.fit. Slovenský prohlížeč si ji vybere sám, nebo ji přepnete v {{Nastavení}} pod položkou {{Jazyk}} volbou {{Slovenčina}}.
Nové účty ve slovenštině začínají s eury, formátují data i čísla po slovensku a umí hledat emoji podle slovenských slov v reakcích i ve zprávách po dvojtečce.
## On-chain převody běží non-stop
Bitcoin mezi Linky a klasickou on-chain peněženkou přesunete přes {{Odeslat do on-chain peněženky}} a {{Přijmout z on-chain peněženky}}. Doteď byla služba občas nedostupná, takže se nikdo nemůže divit, když jste na ni zapomněli. Teď už má běžet non-stop. Pokud chcete přesunout saty na hardwarovou peněženku nebo naopak poslat bitcoin z on-chain peněženky do Linky, klidně to vyzkoušejte.
Odeslání na on-chain se navíc líp sleduje. Na obrazovce převodu teď vidíte svou cílovou adresu a tlačítko {{Otevřít adresu v prohlížeči}}, které ji otevře v prohlížeči blockchainu. Když platba dorazí na on-chain, otevření odkazu transakci zkontroluje a rovnou označí převod jako hotový.
@row
@demo slovak-language | Přepnutí Jazyka na Slovenčina přeloží celou aplikaci a zobrazí zůstatek v eurech.
@demo onchain-send | Dave pošle 100 000 sat do on-chain peněženky, otevře cílovou adresu v prohlížeči a převod se označí jako hotový.
@end
## Rychlejší platby a plynulejší synchronizace
Peněženka by teď měla být znatelně rychlejší, i když v ní máte spoustu Cashu tokenů. Platby z delší dobu používané peněženky zvládá zhruba dvakrát rychleji než dřív.
Plynulejší je i synchronizace mezi zařízeními. Zprávy, kontakty, nabídky i historie plateb se mezi telefonem a počítačem drží v souladu bez jediného přepínače navíc. Stávající data se při prvním otevření verze 26.11.5 převedou sama. Pokud máte Linky na více zařízeních, aktualizujte prosím všechna, aby spolu zůstala v synchronizaci.
## Další opravy v této verzi
- Čekající Lightning platba se ukáže jako zaplacená během pár sekund po vypořádání, bez restartu aplikace.
- Přijaté tokeny se rovnou hlásí jako přijaté místo toho, aby problikly jako neplatné.
- Rychle za sebou poslané zprávy drží pořadí, v jakém odešly.
- Historie plateb ukazuje u Lightning plateb celý poplatek a žádost o platbu označí jako zaplacenou hned, jak dorazí celá částka.
- Hledání kontaktu podle ověřené adresy schová falešné profily, které si tu samou adresu jen přivlastňují.
## Chcete novinky dřív? Zkuste nightly
Pokud nechcete čekat na release, používejte nightly na [nightly.app.linky.fit](https://nightly.app.linky.fit). Nasazuje se tam každá změna, kterou sloučíme do mainu, a běží na stejných produkčních relayích, mintech a sync serverech jako release. Všechno z tohoto článku tam běželo jako první.
Počítejte s tím, že občas něco drhne. Když na to narazíte, dejte nám vědět.`,
    },
    sk: {
      title:
        "Linky 26.11.5: slovenčina, on-chain prevody non-stop a rýchlejšie platby",
      description:
        "Linky aj web teraz hovoria po slovensky, on-chain prevody bežia non-stop s odkazom do prehliadača blockchainu a dlho používané peňaženky platia zhruba dvakrát rýchlejšie.",
      coverAlt:
        "Dve obrazovky Linky: aplikácia prepnutá do slovenčiny so zostatkom v eurách a dokončené on-chain odoslanie s cieľovou adresou a odkazom do prehliadača",
      body: `
Vyšiel Linky 26.11.5. Aplikácia aj web teraz hovoria po slovensky, on-chain prevody bežia non-stop a platby z dlho používaných peňaženiek sú zhruba dvakrát rýchlejšie.
## Linky hovorí po slovensky
Kto doteraz otvoril Linky na slovenskom telefóne, dostal angličtinu. Od verzie 26.11.5 hovorí po slovensky celá aplikácia aj web linky.fit. Slovenský prehliadač si ju vyberie sám, alebo ju prepnete v {{Nastaveniach}} pod položkou {{Jazyk}} voľbou {{Slovenčina}}.
Nové účty v slovenčine začínajú s eurami, formátujú dátumy aj čísla po slovensky a vedia hľadať emoji podľa slovenských slov v reakciách aj v správach po dvojbodke.
## On-chain prevody bežia non-stop
Bitcoin medzi Linky a klasickou on-chain peňaženkou presuniete cez {{Odoslať do on-chain peňaženky}} a {{Prijať z on-chain peňaženky}}. Doteraz bola služba občas nedostupná, takže sa nikto nemôže čudovať, ak ste na ňu pozabudli. Teraz už má bežať non-stop. Ak chcete presunúť saty na hardvérovú peňaženku alebo naopak poslať bitcoin z on-chain peňaženky do Linky, pokojne to vyskúšajte.
Odoslanie na on-chain sa navyše ľahšie sleduje. Na obrazovke prevodu teraz vidíte svoju cieľovú adresu a tlačidlo {{Otvoriť adresu v prehliadači}}, ktoré ju otvorí v prehliadači blockchainu. Keď platba dorazí na on-chain, otvorenie odkazu transakciu skontroluje a rovno označí prevod ako hotový.
@row
@demo slovak-language | Prepnutie Jazyka na Slovenčina preloží celú aplikáciu a zobrazí zostatok v eurách.
@demo onchain-send | Dave pošle 100 000 sat do on-chain peňaženky, otvorí cieľovú adresu v prehliadači a prevod sa označí ako hotový.
@end
## Rýchlejšie platby a plynulejšia synchronizácia
Peňaženka by teraz mala byť citeľne rýchlejšia, aj keď v nej máte veľa Cashu tokenov. Platby z dlhšie používanej peňaženky zvláda zhruba dvakrát rýchlejšie ako predtým.
Plynulejšia je aj synchronizácia medzi zariadeniami. Správy, kontakty, ponuky aj história platieb držia medzi telefónom a počítačom krok bez jediného prepínača navyše. Vaše dáta sa pri prvom otvorení verzie 26.11.5 prevedú samy. Ak máte Linky na viacerých zariadeniach, aktualizujte prosím všetky, aby spolu zostali zosynchronizované.
## Ďalšie opravy v tejto verzii
- Čakajúca Lightning platba sa ukáže ako zaplatená v priebehu pár sekúnd po vybavení, bez reštartu aplikácie.
- Prijaté tokeny sa rovno hlásia ako prijaté namiesto toho, aby preblikli ako neplatné.
- Rýchlo za sebou poslané správy držia poradie, v akom odišli.
- História platieb ukazuje pri Lightning platbách celý poplatok a žiadosť o platbu označí ako zaplatenú hneď, ako dorazí celá suma.
- Hľadanie kontaktu podľa overenej adresy skryje falošné profily, ktoré si tú istú adresu len privlastňujú.
## Chcete novinky skôr? Skúste nightly
Ak nechcete čakať na release, používajte nightly na [nightly.app.linky.fit](https://nightly.app.linky.fit). Nasadzuje sa tam každá zmena, ktorú zlúčime do mainu, a beží na rovnakých produkčných relayoch, mintoch a sync serveroch ako release. Všetko z tohto článku tam bežalo ako prvé.
Počítajte s tým, že občas niečo zadrhne. Keď na to narazíte, dajte nám vedieť.`,
    },
  },
};
