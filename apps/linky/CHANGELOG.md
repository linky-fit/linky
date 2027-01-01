# Changelog

All notable user-facing changes to Linky are documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Every release must include `en-US` followed by `cs-CZ`; the text is also used
on Google Play and must stay within 500 characters per language.

Všechny významné uživatelské změny Linky jsou uvedené v tomto souboru.
Formát vychází z [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Každá vydaná verze musí obsahovat nejprve `en-US` a potom `cs-CZ`; text se
používá také v Google Play a musí se vejít do 500 znaků na jazyk.

## [Unreleased]

### en-US

- Find, add and edit contacts in Settings → Address book.
- Linky now saves your contacts’ public keys on Nostr, encrypted to your identity. You can also choose people from your Nostr lists when adding a contact.
- Linky retries interrupted Cashu receives when the mint responds again.
- Log in to other Nostr apps with Linky: scan their Nostr Connect code or make a link in Settings → Connected apps. All your open devices show an app’s request, and you choose what each app may do without asking.

### cs-CZ

- V Nastavení → Adresář můžeš vyhledávat, přidávat a upravovat kontakty.
- Linky teď ukládá veřejné klíče tvých kontaktů na Nostr zašifrované pro tvou identitu. Při přidávání kontaktu můžeš vybírat i ze svých seznamů na Nostru.
- Jakmile mint znovu odpovídá, Linky zopakuje přerušený příjem Cashu tokenů.
- Přes Linky se přihlásíš do dalších aplikací na Nostru: kódem Nostr Connect, nebo odkazem z Nastavení → Připojené aplikace. Žádost aplikace ukážou všechna tvá otevřená zařízení a u každé aplikace si zvolíš, co smí bez ptaní.

## [26.12.5] - 2026-12-25

### en-US

- To restore Linky, type or paste all 20 recovery words into one field. The words stay hidden until you choose Show. Tap Continue when you’re ready.
- Your existing backup still works.

### cs-CZ

- Při obnově Linky zadejte nebo vložte všech 20 slov obnovovacího seedu do jednoho pole. Slova zůstanou skrytá, dokud neklepnete na Zobrazit. Obnovu spustíte klepnutím na Pokračovat.
- Vaše stávající záloha platí dál.

## [26.12.4] - 2026-12-24

### en-US

- Label payments in your history and tap the QR code on Receive to copy a payment request.
- On iPhone, scan NFC tags in Linky. Before writing, Linky checks the tag and suggests amounts that fit.
- In group chats, type @ to mention a contact or share a listing. Tap a reply to jump to the original message.
- Read the terms and privacy policy before signing up. You can delete your account in Settings or on the web.

### cs-CZ

- Platby v historii si můžete pojmenovat. Klepnutím na QR kód na obrazovce Přijmout zkopírujete žádost o platbu.
- Na iPhonu načtete NFC štítky přímo v Linky. Před zápisem Linky štítek zkontroluje a navrhne částky, které se na něj vejdou.
- Ve skupině přes @ zmíníte kontakt nebo nasdílíte inzerát. Klepnutím na odpověď přejdete na původní zprávu.
- Podmínky a zásady ochrany soukromí si přečtete už před registrací. Účet můžete smazat v nastavení nebo na webu.

## [26.12.3] - 2026-12-15

### en-US

- Review Cashu payments from new mints, see which contacts trust them and choose which mint pays. Linky shares trusted mints with contacts by default. Turn it off in Mints.
- Request Cashu before picking a default mint.
- Anyone can start a group conversation from +, send photos, reply, react and see who read a message. Swipe right to pin it across devices.
- Share links, photos and PDFs from other apps. On desktop, press ↑ to edit your last message or Esc to go back.

### cs-CZ

- Posuďte Cashu platby z nových mintů, uvidíte, kdo jim důvěřuje, a při placení vyberte mint. Sdílení důvěryhodných mintů s kontakty je zapnuté, vypnete ho v sekci Minty.
- O Cashu požádáte i bez výchozího mintu.
- Skupinovou konverzaci založí přes + každý. Posílejte fotky, odpovídejte, reagujte a sledujte přečtení. Přejetím doprava ji připnete na všech zařízeních.
- Sdílejte odkazy, fotky a PDF z jiných aplikací. Na počítači ↑ upraví poslední zprávu, Esc vás vrátí zpět.

## [26.12.2] - 2026-12-13

### en-US

- On iOS and Android, hold a message and slide to react or reply. Notifications show the sender and message, decrypted on your phone.
- Conversations open faster and stay read across devices.
- Clearer settings labels and signup errors.
- On iOS and Android, write your profile or a Cashu token to an NFC tag. Android keeps you signed in when you update.
- Pay Lightning invoices without waiting for a fee estimate. Linky also pays Cashu requests from Macadamia and other NUT-26 wallets.

### cs-CZ

- Na iOS a Androidu podržte zprávu a posuňte prst na reakci nebo odpověď. Oznámení ukáže jméno i zprávu dešifrovanou v telefonu.
- Konverzace se otevírají rychleji a zůstanou přečtené na všech zařízeních.
- Čitelnější nastavení a chyby při registraci.
- Na iOS a Androidu zapíšete na NFC štítek profil i Cashu token. Android vás při aktualizaci neodhlásí.
- Lightning fakturu zaplatíte bez čekání na odhad poplatku. Linky zaplatí i Cashu žádosti z Macadamie a dalších peněženek s NUT-26.

## [26.12.1] - 2026-12-01

### en-US

- Faster Lightning payments; confirmed payments cap the fee at what the dialog showed.
- An unreachable mint no longer blocks payments when another mint covers them; funds from a dropped payment return on the next spend.
- Jump-to-latest button in scrolled-up chats, drafts kept per chat, and swipe-up to dismiss payment banners.
- Fixes: pasted nsec keeps its Lightning address, warnings keep the keypad still, withdrawn listings clear across shares.

### cs-CZ

- Rychlejší Lightning platby; potvrzená platba stojí nejvýš poplatek z dialogu.
- Nedostupný mint neblokuje platby, když má dost peněz jiný; peníze z přerušené platby se vrátí při další platbě.
- Tlačítko skoku na konec v chatu, rozepsané zprávy zůstávají ve svém chatu, lištu platby zavřeš swipem nahoru.
- Opravy: vlastní nsec drží svou lightning adresu, varování neposouvá klávesnici, smazaná nabídka zmizí i přes sdílení.

## [26.11.5] - 2026-11-22

### en-US

- An on-chain send shows its payout address with a link to the explorer; opening it marks the send done once the payout is on chain.
- Searching a contact by a verified address no longer lists other profiles that falsely claim it.
- Linky is available in Slovak.
- Fixes: received tokens no longer read as invalid, quick messages keep their order, history shows the full fee and the right request status, a pending Lightning payment shows as paid right after it settles.

### cs-CZ

- Odeslání do on-chain peněženky ukáže cílovou adresu s odkazem do prohlížeče; po jeho otevření se odeslání označí jako hotové, jakmile je výplata na blockchainu.
- Hledání kontaktu podle ověřené adresy už neukazuje další profily, které si ji jen přivlastňují.
- Linky je dostupné ve slovenštině.
- Opravy: přijaté tokeny už nevypadají jako neplatné, rychle poslané zprávy drží pořadí, historie ukazuje celý poplatek a správný stav žádosti, čekající Lightning platba se hned ukáže jako zaplacená.

## [26.11.4] - 2026-11-18

### en-US

- Logging out and canceling a proxy payment ask to confirm; logging out checks your key backup.
- Swipe a listing to hide or pin it, or to pause your own.
- Tap an amount in a transaction, payment or listing to switch the unit.
- Listings and proxy payments sync across devices.
- Contact search suggests people not yet added and shows who uses Linky.
- Addresses verified on domains like primal.net get a check mark.
- Find emojis by name in reactions, or in messages after a colon, e.g. `:100`.

### cs-CZ

- Odhlášení a zrušení proxy platby chtějí potvrzení; před odhlášením Linky ověří zálohu klíčů.
- Nabídku swipem skryješ nebo připneš, svoji pozastavíš.
- Klepnutím na částku v transakci, platbě nebo nabídce přepneš jednotku.
- Nabídky a proxy platby se synchronizují mezi zařízeními.
- Hledání kontaktů nabídne i nepřidané lidi a ukáže, kdo používá Linky.
- Adresy ověřené na doménách jako primal.net mají fajfku.
- Emoji najdeš podle názvu v reakcích i ve zprávě po dvojtečce, třeba `:100`.

## [26.11.3] - 2026-11-10

### en-US

- In Goods & services, a listing can be free or have its price agreed.
- Hidden listings stay hidden on all devices, strangers' too; blocked people's listings no longer show.
- Choose who sees each listing: contacts, your network (their contacts too) or one group. A stranger's listing shows the contacts it came through, and you can write to its author without adding them. Settings can stop passing listings on.
- On-chain sends and receives have separate fees; the first send stays on screen.

### cs-CZ

- Ve zboží a službách může být nabídka zdarma nebo s cenou dohodou.
- Skryté nabídky zůstanou skryté na všech zařízeních, i od neznámých; nabídky blokovaných se nezobrazují.
- Vyberete, kdo nabídku uvidí: kontakty, síť (i kontakty kontaktů) nebo skupina. U cizí nabídky uvidíte kontakty, přes které přišla, a autorovi napíšete i bez přidání. V nastavení lze vypnout předávání nabídek dál.
- Odeslání na on-chain a příjem z něj mají vlastní poplatky; první odeslání zůstane na obrazovce.

## [26.11.2] - 2026-11-07

### en-US

- Higher contrast throughout the UI.
- In Goods & services, add photos and multiple descriptions to listings, and share listings in messages.
- Settings now offer a direct way to support Linky regularly and a What's new section.

### cs-CZ

- Výraznější kontrasty v UI
- Ve zboží a službách můžete vkládat fotky a více popisků. Inzeráty můžete také sdílet ve zprávě.
- V nastavení je nově přímá možnost pravidelné podpory Linky a také body, co je v aplikaci nového.

## [26.11.1] - 2026-11-05

### en-US

- A fresh look in light and dark, without outlines: messages from one person group together, a payment shows its amount right in the chat, the wallet history is grouped by day with + and − amounts, and every contact keeps one picture everywhere. Settings, the tutorial and empty pages are tidier. On a computer, every section keeps its list beside the open page, and the wallet shows its whole history next to the balance.

### cs-CZ

- Nový vzhled ve světlém i tmavém režimu, bez obrysů: zprávy od jednoho člověka se seskupují, platba ukazuje částku přímo v chatu, historie peněženky je po dnech s částkami + a − a každý kontakt má všude stejný obrázek. Nastavení, tutoriál i prázdné stránky jsou přehlednější. Na počítači má každá sekce seznam vedle otevřené stránky a peněženka ukazuje celou historii vedle zůstatku.

## [26.10.11] - 2026-11-04

### en-US

- The bottom bar's Proxy payments became Collaboration: bank transfers paid by a friend, cash, goods and services in one place. Say whether you offer or look for cash; contacts who also saved you see it, and the beacon carries it. Add goods or services with a price, and see what your contacts offer or want, visible only between contacts who saved each other.
- The scanner sits top right on every main tab, and a send from a long-used wallet is fast again.

### cs-CZ

- Z Proxy plateb v dolní liště je Spolupráce: platební převody za kamaráda, hotovost, zboží a služby na jednom místě. Řekněte, jestli hotovost nabízíte nebo poptáváte; uvidí to kontakty, které si uložily i vás, a vysílá to i maják. Přidejte zboží nebo službu s cenou a uvidíte, co nabízejí nebo shánějí vaše kontakty, jen mezi vzájemně uloženými kontakty.
- Skener je vpravo nahoře na každé hlavní záložce a odeslání z dlouho používané peněženky je zase rychlé.

## [26.10.10] - 2026-10-31

### en-US

- On-chain bitcoin transfers and the Bluetooth beacon for nearby contacts are available to everyone; they no longer need the experimental features switch.
- A Lightning invoice without an amount opens its own pay page: you see its description and your balance, type the amount with the likely fee under it, and tap Pay. Paying it no longer fails.

### cs-CZ

- On-chain bitcoinové převody a Bluetooth maják pro kontakty v okolí jsou dostupné všem; už nevyžadují zapnuté experimentální funkce.
- Lightning faktura bez částky otevře vlastní platební stránku: vidíte její popis a svůj zůstatek, zadáte částku s odhadem poplatku pod ní a klepnete na Zaplatit. Její platba už neselže.

## [26.10.9] - 2026-10-30

### en-US

- On-chain sends show one amount, stepped down or up, with the fee below it, and go out the moment you tap Send; on-chain receives explain the terms, then show one address in groups of four, and once the bitcoin arrives only the status, what you get and a link to the transaction.
- Every payment in the history opens on its own page instead of unfolding in the list, and the rows carry no chevrons. Lightning and Cashu payments carry icons instead of emoji, a pending on-chain transaction shows as a green dot next to "Show transactions", an ecash receipt reads "Received at your address", and the mint list lost its frames.
- The hardware wallet banner is gone.
- Payments report their progress in a small banner at the top of the screen instead of covering it, so you can keep typing while a payment is sent or arrives.
- Recurring payments go out at their due time without a countdown.
- Paying a Lightning invoice shows the fee estimate before you confirm, and Lightning address payments show it under the amount.

### cs-CZ

- On-chain odeslání ukazuje jednu částku, kterou lze snížit či zvýšit, s poplatkem pod ní, a odejde hned po klepnutí na Odeslat; on-chain příjem vysvětlí podmínky, pak ukáže jednu adresu po čtyřech znacích a po příchodu bitcoinů už jen stav, co dostanete a odkaz na transakci.
- Každá platba v historii se otevře na vlastní stránce místo rozbalení v seznamu a řádky nemají šipky. Platby přes Lightning a Cashu mají ikony místo emoji, nevyřízená on-chain transakce se ukazuje zelenou tečkou u „Zobrazit transakce“, přijatý ecash se jmenuje „Přijato na adresu“ a seznam mincoven přišel o rámečky.
- Zmizel banner o hardwarové peněžence.
- Platby hlásí průběh v malém proužku nahoře místo překrytí celé obrazovky, takže můžete dál psát, zatímco platba odchází nebo přichází.
- Pravidelné platby odcházejí v termínu bez odpočtu.
- Platba Lightning faktury ukáže odhad poplatku před potvrzením a platby na Lightning adresu ho ukážou pod částkou.

## [26.10.8] - 2026-10-24

### en-US

- Experimental on-chain bitcoin transfers now show in the Android app too.

### cs-CZ

- Experimentální on-chain bitcoinové převody se teď zobrazí i v aplikaci pro Android.

## [26.10.7] - 2026-10-23

### en-US

- Selected text in a field is highlighted again.
- The loading screen writes the L in one clean stroke.
- The Lightning address field offers "Reserve address"; a bought address is saved right away and celebrated.
- Experimental: send to an on-chain bitcoin wallet in fixed amounts and receive from one in any amount up to a limit, from Send and Receive. The wallet shows pending ones, and a notification says when one is ready or done.

### cs-CZ

- Označený text v poli je zase zvýrazněný.
- Načítací obrazovka vypíše L jedním čistým tahem.
- Pole Lightning adresa nabízí „Rezervovat adresu“; koupená adresa se uloží hned a oslaví.
- Experimentální: posílání do on-chain bitcoinové peněženky v pevných částkách a příjem z ní v libovolné částce do limitu, přes Odeslat a Přijmout. Peněženka ukáže rozpracované transakce a upozornění dá vědět, až budou připravené nebo hotové.

## [26.10.6] - 2026-10-15

### en-US

- Pay and get paid by other Cashu wallets through NUT-18 payment requests.
- A payment request you made counts as paid only once its full amount arrives.
- Offline, a payment fails right away instead of waiting in a queue.
- Recent dates read "2h ago" instead of full timestamps.
- The paid screen shows the payee's profile name.
- Sent messages reliably show as seen; profiles load reliably from busy relays.

### cs-CZ

- Placení a přijímání plateb s jinými Cashu peněženkami přes žádosti o platbu NUT-18.
- Vaše žádost o platbu je zaplacená, až když dorazí celá částka.
- Bez připojení platba hned selže, místo aby čekala ve frontě.
- Nedávné časy ukazují „před 2 h“ místo celého data.
- Obrazovka zaplacení ukazuje jméno z profilu příjemce.
- Odeslané zprávy se spolehlivě ukážou jako přečtené; profily se spolehlivě načtou i z vytížených relayů.

## [26.10.5] - 2026-10-12

### en-US

- Requires Android 7.0 or newer.
- Delete a message for both sides; react with any emoji.
- Delete contacts with undo; block and unblock them on all your devices.
- Notifications without Google Play Services via UnifiedPush (e.g. ntfy).
- Restore an account with one paste or 20 checked words.
- Settings: switch to a custom Nostr identity and back; replay the tutorial.
- ₿ shows bitcoin with 8 decimals; tap a token in a chat to switch units.
- Add contact is built around QR scanning.

### cs-CZ

- Vyžaduje Android 7.0+.
- Smazání zprávy u obou stran; reakce jakýmkoli emoji.
- Smazání kontaktů s vrácením, blokování a odblokování na všech zařízeních.
- Notifikace bez Google Play Services přes UnifiedPush (např. ntfy).
- Obnova účtu jedním vložením či 20 kontrolovanými slovy.
- Nastavení: přepnutí na vlastní Nostr identitu a zpět; opakování tutoriálu.
- ₿ ukazuje bitcoin s 8 desetinnými místy; klepnutím na token v chatu přepnete jednotku.
- Přidat kontakt stojí na skenování QR.

## [26.10.4] - 2026-10-12

### en-US

- Delete a message for both sides; react with any emoji.
- Delete contacts with undo, block them and unblock them in Settings, on all your devices.
- Notifications without Google Play Services via UnifiedPush (e.g. ntfy).
- Restore an account with one paste or 20 checked words.
- Settings: a Nostr identity page to switch to a custom identity and back; replay the tutorial.
- ₿ shows bitcoin with 8 decimals; tap a token in a chat to switch units.
- Add contact is built around QR scanning.

### cs-CZ

- Smazání zprávy u obou stran; reakce jakýmkoli emoji.
- Kontakty jde smazat i vrátit zpět, zablokovat a v Nastavení odblokovat, na všech zařízeních.
- Notifikace bez Google Play Services přes UnifiedPush (např. ntfy).
- Obnova účtu jedním vložením či 20 kontrolovanými slovy.
- Nastavení: Nostr identita s přepnutím na vlastní identitu a zpět; opakování tutoriálu.
- ₿ ukazuje bitcoin s 8 desetinnými místy; klepnutím na token v chatu přepnete jednotku.
- Přidat kontakt stojí na skenování QR.

## [26.10.3] - 2026-10-05

### en-US

- Log into websites with your Nostr identity: scan or open a nostrconnect:// link and confirm.
- A shared profile link (linky.fit/p/…) opens the person as a contact and a chat; Profile has a Share button.
- Experimental: follow company announcements (Keryx) from Settings.
- Messages from a contact saved twice stay in one chat; a scanned profile QR finds the existing contact.
- Fixed profile editing with a custom identity and wallet buttons on small screens.

### cs-CZ

- Přihlášení na weby přes Nostr identitu: naskenujte nebo otevřete odkaz nostrconnect:// a potvrďte.
- Sdílený odkaz na profil (linky.fit/p/…) otevře osobu jako kontakt i chat; v Profilu je tlačítko Sdílet.
- Experimentální: odběr oznámení firem (Keryx) z Nastavení.
- Zprávy od kontaktu uloženého dvakrát zůstávají v jednom chatu; naskenovaný QR profilu najde existující kontakt.
- Opravena úprava profilu s vlastní identitou a tlačítka peněženky na malých displejích.

## [26.10.2] - 2026-10-03

### en-US

- Recurring payments: pay a contact daily, weekly or monthly in sats or your currency; one of your devices sends each payment.
- Proxy payments have their own tab and accept Pix (Brazil) and payme.sk codes.
- Notes on payments, requests, tokens and top-ups.
- Light, dark or automatic theme; Brazilian Portuguese and BRL.
- Redesigned onboarding with new avatars.
- Safer top-ups; a Lightning address can't take over a contact.
- Blocks and archived chats sync across devices.

### cs-CZ

- Pravidelné platby: plaťte kontaktu denně, týdně či měsíčně v satech nebo ve vaší měně; každou platbu odešle jedno z vašich zařízení.
- Proxy platby mají vlastní záložku a přijímají kódy Pix (Brazílie) a payme.sk.
- Popisky plateb, žádostí, tokenů a dobití.
- Světlý, tmavý či automatický vzhled; brazilská portugalština a BRL.
- Nový úvod s novými avatary.
- Bezpečnější dobíjení; Lightning adresa nepřevezme kontakt.
- Blokace a archivované chaty se synchronizují mezi zařízeními.

## [26.10.1] - 2026-10-02

### en-US

- Payments animate from the moment you press Send and show the contact and amount.
- Cashu receives cut short by a reload resume; tokens whose mint is down are kept as pending and retried.
- History lists each payment once, without failed attempts.
- Receive method (Cashu, Universal, Lightning) is in Settings > Payments; any Evolu server can be removed.
- LNURL-auth login shows a success screen.
- Logout erases data in every tab; fixed startup on iOS 16.

### cs-CZ

- Animace platby začne hned po stisku Odeslat a ukáže kontakt a částku.
- Cashu příjem přerušený obnovením stránky se dokončí; tokeny s nedostupným mintem se uchovají jako čekající a zkouší se znovu.
- Historie ukazuje každou platbu jednou, bez neúspěšných pokusů.
- Způsob přijímání (Cashu, Univerzální, Lightning) je v Nastavení > Platby; každý Evolu server jde odebrat.
- Přihlášení přes LNURL-auth ukáže obrazovku úspěchu.
- Odhlášení smaže data ve všech kartách; opraveno spuštění na iOS 16.

## [26.9.21] - 2026-09-28

### en-US

- Bottom navigation with Profile, Contacts, Wallet and Settings; contact search and group filter open from the filter button in the top bar.
- Wallet: balance per mint, moving funds between mints with a fee estimate, adding a mint and choosing the default one from its page; synced "Allow test mints" switch.
- Proxy payments settings page with manual bank-transfer entry; one-tap chat archive with undo.
- Long contact names are shortened in lists; app data export fixed on Android.

### cs-CZ

- Dolní navigace s Profilem, Kontakty, Peněženkou a Nastavením; hledání kontaktů a filtr skupin se otevírají tlačítkem filtru v horní liště.
- Peněženka: zůstatek podle mintu, přesun mezi minty s odhadem poplatku, přidání mintu a volba výchozího z jeho stránky; přepínač „Povolit testovací minty“.
- Stránka nastavení proxy plateb s ručním zadáním převodu; archivace chatu jedním klepnutím s možností vrátit zpět.
- Dlouhá jména kontaktů se zkracují; opraven export dat na Androidu.

## [26.9.20] - 2026-09-25

### en-US

- Fixed local storage recovery: a write interrupted by a reload is now rolled back safely instead of leaving the database damaged.
- Proxy payments: a canceled payment now shows as closed for the recipient, late delivery receipts no longer roll back newer state, and losing acceptances close after a delayed winner decision.

### cs-CZ

- Opravena obnova místního úložiště: zápis přerušený obnovením stránky se nyní bezpečně vrátí zpět místo poškození databáze.
- Proxy platby: zrušená platba se příjemci nyní zobrazí jako uzavřená, opožděná potvrzení o doručení už nevracejí novější stav a neúspěšná přijetí se po opožděném rozhodnutí o vítězi uzavřou.

## [26.9.19] - 2026-09-20

### en-US

- Receiving or sending a Cashu token worth no more than the mint's fee is now refused up front with a clear message, instead of failing at the mint.

### cs-CZ

- Přijetí nebo odeslání Cashu tokenu, jehož hodnota nepřevyšuje poplatek mintu, se nyní předem odmítne se srozumitelnou hláškou místo selhání u mintu.

## [26.9.18] - 2026-09-19

### en-US

- Updated data sync and storage, with automatic migration of existing data and a new chat storage screen.
- Fixed sending issued Cashu tokens to contacts and repeated attempts to accept spent tokens.
- Improved payment handling and security; Cashu tokens are now hidden in inspector logs.

### cs-CZ

- Aktualizovaná synchronizace a ukládání dat s automatickým převodem stávajících dat a novou obrazovkou úložiště chatu.
- Opravené odesílání vydaných Cashu tokenů kontaktům a opakované pokusy o přijetí utracených tokenů.
- Vylepšené zpracování plateb a zabezpečení; Cashu tokeny jsou nyní skryté v záznamech inspektoru.

## [26.9.17] - 2026-09-16

### en-US

- Saving recovery seeds to a password manager no longer sends them to Linky's server.
- Improved security when opening payment-file URLs.
- Disabled Android app backups.

### cs-CZ

- Ukládání obnovovací fráze do správce hesel ji už neposílá na server Linky.
- Zvýšené zabezpečení při otevírání odkazů na platební soubory.
- Vypnuté zálohování aplikace v Androidu.

## [26.9.16] - 2026-09-14

### en-US

- Wallet recovery now shows activity and scan progress across mint keysets while looking for missing tokens.
- Pending tokens now show only outgoing transfers.

### cs-CZ

- Obnova peněženky nyní při hledání chybějících tokenů zobrazuje probíhající činnost a průběh prohledávání sad klíčů mintů.
- Čekající tokeny nyní zobrazují pouze odchozí převody.

## [26.9.15] - 2026-09-14

### en-US

- Reclaim unspent Cashu tokens, including tokens written to NFC, and inspect individual coin proofs.
- Improved wallet recovery refreshes recovered coins and keeps tokens that can still be claimed accessible.

### cs-CZ

- Vraťte neutracené Cashu tokeny do peněženky, včetně tokenů zapsaných na NFC, a prohlížejte jednotlivé doklady mincí.
- Vylepšená obnova peněženky vymění obnovené mince za nové a zachová přístup k tokenům, které lze stále vyzvednout.

## [26.9.14] - 2026-09-12

### en-US

- The animated QR for a large Cashu token can now be switched off on the token page, and its scan progress stays visible on Android.

### cs-CZ

- Animovaný QR kód velkého Cashu tokenu lze nyní na stránce tokenu vypnout a průběh načítání zůstává na Androidu viditelný.

## [26.9.13] - 2026-09-12

### en-US

- Large Cashu tokens that do not fit a single QR code are now shown as an animated QR, and the scanner reads animated codes from other wallets, including the Android native scanner.

### cs-CZ

- Velké Cashu tokeny, které se nevejdou do jednoho QR kódu, se nyní zobrazují jako animovaný QR kód a čtečka umí animované kódy z jiných peněženek načíst, včetně nativní čtečky na Androidu.

## [26.9.12] - 2026-09-11

### en-US

- Existing installations now add Linky's Evolu and Nostr relays automatically, improving sync and message delivery while preserving custom relay settings.

### cs-CZ

- Stávající instalace nyní automaticky přidají servery Linky pro Evolu a Nostr, což zlepšuje synchronizaci a doručování zpráv a zachová vlastní nastavení relayů.

## [26.9.11] - 2026-09-11

### en-US

- Wallet storage now tracks individual coin proofs and payment operations, improving cross-device sync, backups, and recovery after interrupted payments.

### cs-CZ

- Peněženka nyní ukládá jednotlivé doklady mincí a platební operace, což zlepšuje synchronizaci mezi zařízeními, zálohy a obnovu po přerušených platbách.

## [26.9.10] - 2026-09-11

### en-US

- Motion permission is now requested only when you enable tilt-to-show-profile in settings. Opening your profile no longer prompts for it, and the setting stays off if permission is denied.

### cs-CZ

- O oprávnění k pohybovým senzorům aplikace požádá jen při zapnutí zobrazení profilu nakloněním v nastavení. Otevření profilu už žádost nevyvolá a při zamítnutí zůstane funkce vypnutá.

## [26.9.9] - 2026-09-11

### en-US

- Sign in to websites by scanning LNURL login QR codes.
- Tilt your phone toward someone to show your contact QR.
- Preview multiple chat attachments before sending, paste images, and zoom image previews.
- Fixed chat controls around the keyboard and system navigation.
- Pending Lightning payments settle when you return; improved top-up status and backup imports.
- Payment telemetry retries no longer delay chat reactions.

### cs-CZ

- Přihlášení na web naskenováním LNURL přihlašovacího QR kódu.
- Nakloněním telefonu k druhému člověku zobrazíte svůj kontaktní QR kód.
- Náhled více příloh před odesláním, vkládání obrázků a přibližování náhledů.
- Opraveno umístění ovládání chatu u klávesnice a systémové navigace.
- Čekající Lightning platby se dokončí po návratu; vylepšen stav dobíjení a import záloh.
- Opakované odesílání platební telemetrie už nezdržuje reakce v chatu.

## [26.9.8] - 2026-09-09

### en-US

- Pending wallet funds are shown separately and preserved when spending.
- Top-ups update from mint notifications and reconnect after interruptions.
- Improved wallet restore and sync recovery while preserving local history.
- Stalled startup can now be recovered without replacing the running app.
- Fixed message edits and completed German translations.

### cs-CZ

- Čekající prostředky jsou zobrazené zvlášť a při placení zůstávají zachované.
- Dobití se aktualizuje podle oznámení mintu a po výpadku obnoví spojení.
- Vylepšena obnova peněženky a synchronizace se zachováním místní historie.
- Zaseknuté spouštění lze nyní obnovit bez nahrazení běžící aplikace.
- Opraveny úpravy zpráv a doplněny německé překlady.

## [26.9.7] - 2026-09-04

### en-US

- Payments sent to your `<npub>@npub.cash` address are now collected automatically alongside `<npub>@linky.fit` payments.
- Fixed changing the default mint when your profile uses another Lightning address.

### cs-CZ

- Platby poslané na vaši adresu `<npub>@npub.cash` se nyní automaticky přijmou stejně jako platby na `<npub>@linky.fit`.
- Opravena změna výchozího mintu, když profil používá jinou Lightning adresu.

## [26.9.6] - 2026-09-03

### en-US

- Scanned bank QR payments (SPD, EPC, PAY by square) can be edited before sending the offer; account and BIC are checked.
- Contact search: faster, results stream in, Linky users and NIP-05 matches come first, accent-insensitive.
- Lightning addresses work in any letter case; fixed-amount LNURL payments survive re-quotes; server errors are shown.
- Receive amounts can be pasted from the clipboard.
- Mint fee estimate shows one decimal.
- No more automatic swapping to the main mint.

### cs-CZ

- Bankovní QR platby (SPD, EPC, PAY by square) lze před odesláním nabídky upravit; účet a BIC se kontrolují.
- Hledání kontaktů: rychlejší, výsledky přibývají průběžně, uživatelé Linky a NIP-05 shody první, bez ohledu na diakritiku.
- Lightning adresy nezávisí na velikosti písmen; LNURL platby s pevnou částkou přežijí přepočet; chyby serveru se zobrazí.
- Částku k přijetí lze vložit ze schránky.
- Odhad poplatku mintu má jedno desetinné místo.
- Zrušen automatický převod do hlavního mintu.

## [26.9.5] - 2026-09-01

### en-US

- Proxy payment offers can reach recipients one by one with an adjustable delay; recipients keep their order and queued contacts are visible in the offer detail.
- The proxy payment detail shows a four-step progress bar, names who accepted, and the amount can be tapped to switch its unit.
- Clearer payer view: the confirmation button sits right under the QR code and payment details are collapsed by default.
- New Linky users now appear in add-contact suggestions right after finishing sign-up.

### cs-CZ

- Nabídky proxy plateb lze posílat příjemcům postupně s nastavitelnou prodlevou; příjemci mají dané pořadí a čekající kontakty jsou vidět v detailu nabídky.
- Detail proxy platby ukazuje čtyřdílný ukazatel průběhu, jméno toho, kdo nabídku přijal, a klepnutím na částku lze přepnout jednotku.
- Přehlednější pohled plátce: potvrzení je hned pod QR kódem a detaily platby jsou sbalené.
- Noví uživatelé Linky se hned po dokončení registrace zobrazují v návrzích při přidávání kontaktu.

## [26.9.4] - 2026-09-01

### en-US

- Reworked Cashu wallet internals for more reliable sends, receives, top-ups, Lightning payments, and token recovery.
- Existing balances and unfinished top-ups or automatic swaps now migrate safely to the new wallet engine.

### cs-CZ

- Přepracované vnitřní fungování Cashu peněženky zvyšuje spolehlivost odesílání, příjmu, dobíjení, Lightning plateb a obnovy tokenů.
- Stávající zůstatky a nedokončená dobití či automatické převody se bezpečně převedou do nové peněženky.

## [26.9.3] - 2026-08-28

### en-US

- Search for new contacts by name: the add-contact screen shows up to three matching Nostr profiles, with exact npub/NIP-05 matches highlighted.
- The add-contact screen lists the newest Linky users from the last hour.
- New-profile setup is split into two steps: pick your name, then choose how others see you — upload a photo, take a selfie with the front camera, or edit the generated avatar.
- Refreshed welcome screen with clearer texts.

### cs-CZ

- Hledání nových kontaktů podle jména: obrazovka přidání kontaktu ukáže až tři odpovídající Nostr profily, přesná shoda npub/NIP-05 je zvýrazněná.
- Obrazovka přidání kontaktu ukazuje nejnovější uživatele Linky za poslední hodinu.
- Vytvoření profilu je rozdělené do dvou kroků: nejdřív jméno, potom jak tě uvidí ostatní — nahrát fotku, vyfotit selfie přední kamerou nebo upravit vygenerovaného avatara.
- Přepracovaná úvodní obrazovka s jasnějšími texty.

## [26.9.2] - 2026-08-26

### en-US

- Send PDF files in chat (up to 2 MB); recipients see a preview and can open or save them.
- Add contacts mentioned in a message to a group straight from the chat.
- Redesigned main mint selection with a Recommended badge and fees shown for the selected mint.
- Custom mint URLs no longer need the https:// prefix.
- Bank payment offers now show clearly when the payout was rejected.

### cs-CZ

- Posílání PDF v chatu (do 2 MB); příjemce vidí náhled a může PDF otevřít nebo uložit.
- Kontakty ze zprávy lze přidat do skupiny přímo z chatu.
- Přepracovaný výběr hlavního mintu se štítkem Doporučeno a poplatky u zvoleného mintu.
- Vlastní URL mintu už nevyžaduje předponu https://.
- Nabídky bankovní platby nyní jasně ukazují zamítnutou výplatu.

## [26.9.1] - 2026-08-15

### en-US

- Messages and payment offers now recover more reliably after relay interruptions.
- Archived contacts keep their chat history and return automatically when a new message arrives.
- Fixed competing proxy-payment acceptances and profile updates after changing Nostr keys.

### cs-CZ

- Zprávy a nabídky plateb se nyní po výpadku relay serveru obnovují spolehlivěji.
- Archivované kontakty si zachovají historii chatu a po nové zprávě se automaticky obnoví.
- Opraveny souběžné příjmy proxy plateb a aktualizace profilu po změně Nostr klíčů.

## [26.9.0] - 2026-08-07

### en-US

- Linky now asks for consent before using temporary in-memory storage when persistent browser storage is unavailable.
- Improved chat layout and scrolling around the keyboard on iOS.
- Tapping actions next to an input no longer dismisses the keyboard unnecessarily.
- Message actions now appear above the chat composer on iOS.

### cs-CZ

- Linky se nyní zeptá na souhlas s použitím dočasné paměti, pokud není dostupné trvalé úložiště prohlížeče.
- Vylepšeno rozložení a posouvání chatu kolem klávesnice na iOS.
- Klepnutí na akce vedle vstupního pole už zbytečně nezavírá klávesnici.
- Akce zpráv se na iOS nyní zobrazují nad polem pro psaní.

## [26.8.5] - 2026-08-05

### en-US

- App updates now apply automatically on startup instead of showing an update banner.
- Short conversations stay scrollable above the keyboard on iOS.
- The conversation stays visible behind the reaction menu.
- Fixed a loading loop when creating an incognito profile.

### cs-CZ

- Aktualizace aplikace se nyní při spuštění použijí automaticky místo zobrazení lišty s výzvou.
- Krátké konverzace jdou na iOS posouvat i nad otevřenou klávesnicí.
- Konverzace zůstává viditelná za nabídkou reakcí.
- Opravena smyčka načítání při vytváření inkognito profilu.

## [26.8.4] - 2026-08-04

### en-US

- Fixed a crash when opening the app from a notification while it was closed.
- Notification setup now reports when push is not supported in the build instead of showing "Denied".

### cs-CZ

- Opraven pád aplikace při otevření z notifikace ve chvíli, kdy byla aplikace vypnutá.
- Nastavení notifikací nyní hlásí, když build nepodporuje push, místo zobrazení „Zamítnuto".

## [26.8.3] - 2026-08-03

### en-US

- Messages and proxy payment offers now recover more reliably after an internet or relay outage, without requiring an app restart.
- The Android QR scanner falls back to a full-screen preview when needed.
- The public website has refreshed privacy icons.

### cs-CZ

- Zprávy a nabídky proxy plateb se po výpadku internetu nebo relay serveru obnoví spolehlivěji, bez nutnosti restartovat aplikaci.
- QR skener na Androidu v případě potřeby použije náhled přes celou obrazovku.
- Veřejný web má nové ikony soukromí.

## [26.8.2] - 2026-08-02

### en-US

- Proxy payments now group active offers, show previous response times, handle simultaneous recipients more clearly, and let either side add one minute.
- Payment confirmations stay attached to the offer and offer statuses are clearer in chats.
- The Android QR preview now fits the visible scanning frame.
- Language selection has its own settings page.
- The public website has a refreshed hero image and layout.

### cs-CZ

- Proxy platby nově seskupují aktivní nabídky, ukazují předchozí časy odezvy, přehledněji řeší více příjemců a oběma stranám dovolují přidat minutu.
- Potvrzení platby zůstává u nabídky a její stav je v chatu čitelnější.
- Náhled QR skeneru na Androidu nyní odpovídá viditelnému rámečku.
- Výběr jazyka má vlastní stránku nastavení.
- Veřejný web má nový úvodní obrázek a upravené rozložení.

## [26.8.1] - 2026-08-01

### en-US

- New desktop navigation makes contacts, wallet, and settings clearer.
- The app is now available in German.
- Contacts can belong to multiple groups; contacts mentioned in a message can be saved together.
- Bank QR payments support Czech SPD, Slovak PAY by square, and European EPC/SEPA.
- Decimal input can be enabled for fiat amounts.
- The scanner focuses better, supports camera switching, and reads QR codes more reliably.
- Push notification reliability has been improved.

### cs-CZ

- Nové desktopové rozhraní zpřehledňuje kontakty, peněženku a nastavení.
- Aplikace je nově dostupná také v němčině.
- Kontakt může patřit do více skupin a kontakty zmíněné v přijaté zprávě lze uložit najednou.
- Bankovní QR platby podporují české SPD, slovenské PAY by square i evropské EPC/SEPA.
- U částek ve fiat měnách lze zapnout desetinné zadávání.
- Skener lépe vybírá a ostří kameru, umožňuje přepínání kamer a spolehlivěji čte QR kódy.
- Vylepšili jsme spolehlivost push notifikací.

## [26.7.10] - 2026-07-31

### en-US

- Bank payment offers now survive an app reload on the device where they were created.
- Nostr inbox processing is more consistent across active chats, background sync, reactions, and unknown senders.
- Cashu message payments and wallet operations are more reliable.
- Startup and push registration no longer perform unnecessary work before login.

### cs-CZ

- Nabídky bankovní platby nově přežijí opětovné načtení aplikace na zařízení, kde vznikly.
- Zpracování Nostr zpráv je jednotnější v otevřeném chatu, synchronizaci na pozadí, reakcích i u neznámých odesílatelů.
- Cashu platby ve zprávách a operace peněženky jsou spolehlivější.
- Spuštění aplikace a registrace push již před přihlášením nedělají zbytečnou práci.

## [26.7.9] - 2026-07-30

### en-US

- Desktop now offers a split contacts-and-wallet view with persistent search and filters.
- Mobile scrolling, swipe gestures, chat positioning around the keyboard, and Android back navigation are smoother and more predictable.
- Chat, Cashu, owner-lane sync, and push delivery received broad stability and performance fixes.
- Automated tests now run in CI.

### cs-CZ

- Desktop nově nabízí rozdělený pohled na kontakty a peněženku s trvale dostupným hledáním a filtry.
- Posouvání na mobilu, gesta, pozice chatu při otevření klávesnice a tlačítko Zpět na Androidu fungují plynuleji a předvídatelněji.
- Chat, Cashu, synchronizace datových větví a push dostaly řadu oprav stability a výkonu.
- Automatické testy se nově spouštějí v CI.

## [26.7.8] - 2026-07-28

### en-US

- Proxy bank payments now have a dedicated progress screen with clearer status, countdowns, recipient handling, and direct notification links.
- Active proxy offers stay visible while navigating contacts and chats.
- The Push/Service Worker debug page no longer overlaps on small screens.

### cs-CZ

- Proxy bankovní platby mají vlastní obrazovku průběhu s jasnějšími stavy, odpočtem, správou příjemců a přímými odkazy z notifikací.
- Aktivní proxy nabídky zůstávají viditelné při pohybu mezi kontakty a chaty.
- Ladicí stránka Push/Service Worker se na malých displejích již nepřekrývá.

## [26.7.7] - 2026-07-28

### en-US

- Android native push notifications are now enabled for production builds.
- The Back up keys guide now opens and completes correctly, with clearer copy instructions.

### cs-CZ

- Produkční sestavení pro Android nově podporuje nativní push notifikace.
- Průvodce zálohou klíčů se nyní správně otevírá i dokončuje a má srozumitelnější pokyny ke kopírování.

## [26.7.6] - 2026-07-22

### en-US

- Cashu tokens and proofs are displayed more clearly in chats, including overpaid invoice change.
- Notification taps now open the relevant conversation directly.
- Image uploads are smaller and more reliable, and LNURL/lightning-address handling has improved.
- Identity and older local-first data lanes load and synchronize more reliably.
- Zapstore releases are now automated.

### cs-CZ

- Cashu tokeny a proofs jsou v chatu přehlednější, včetně vrácené hodnoty z přeplacené faktury.
- Klepnutí na notifikaci nově otevře příslušnou konverzaci.
- Obrázky se nahrávají úsporněji a spolehlivěji a zlepšilo se zpracování LNURL i lightning adres.
- Identita a starší větve lokálních dat se načítají a synchronizují spolehlivěji.
- Vydávání přes Zapstore je automatizované.

## [26.7.5] - 2026-07-13

### en-US

- Contacts shared in chat are now shown as interactive pills and groups can be mentioned at once.
- Profile photos can be cropped before saving.
- Archived contacts are easier to recognize and restore.
- Bank-payment reimbursements have a dedicated notification.
- The wallet warns when a larger balance may be better suited to hardware-wallet support.

### cs-CZ

- Kontakty sdílené v chatu se zobrazují jako interaktivní štítky a lze zmínit celou skupinu najednou.
- Profilovou fotku lze před uložením oříznout.
- Archivované kontakty lze snáz poznat a obnovit.
- Proplacení bankovní platby má vlastní notifikaci.
- Peněženka upozorní, když už může být pro větší zůstatek vhodnější hardwarová peněženka.

## [26.7.4] - 2026-07-10

### en-US

- Adding a contact now suggests people you might know and opens existing contacts instead of duplicating them.
- Notifications show contact names more consistently.
- Custom lightning-address validation and purchase flow have improved.
- Proxy-payment loading and bank-app handoff are more reliable.
- Long bursts of notifications no longer flood the screen with toasts.

### cs-CZ

- Přidávání kontaktu nově nabízí lidi, které možná znáte, a existující kontakt otevře místo vytvoření duplicity.
- Notifikace zobrazují jména kontaktů jednotněji.
- Zlepšilo se ověření i nákup vlastní lightning adresy.
- Načítání proxy plateb a předání do bankovní aplikace je spolehlivější.
- Větší množství notifikací již nezahltí obrazovku oznámeními.

## [26.7.3] - 2026-07-06

### en-US

- The new-contact screen can search by npub, NIP-05, or reserved name as you type.
- Search results can be opened directly, while unknown identifiers can be used to create a contact manually.
- Contact onboarding has been updated for the new search flow.
- Avatar choices and icons have been expanded and polished.

### cs-CZ

- Obrazovka nového kontaktu umí během psaní hledat podle npub, NIP-05 nebo rezervovaného jména.
- Výsledek lze rovnou otevřít a z neznámého identifikátoru ručně vytvořit kontakt.
- Průvodce přidáním kontaktu odpovídá novému hledání.
- Výběr avatarů a ikon byl rozšířen a upraven.

## [26.7.2] - 2026-07-04

### en-US

- Notification setup and delivery checks are more reliable.
- Master keys now have a dedicated settings page with explicit show and hide controls.
- Transaction history calculates and displays Lightning fees more accurately.

### cs-CZ

- Nastavení a kontrola doručování notifikací jsou spolehlivější.
- Hlavní klíče mají vlastní stránku nastavení s jasným zobrazením a skrytím.
- Historie transakcí počítá a zobrazuje Lightning poplatky přesněji.

## [26.7.1] - 2026-07-02

### en-US

- Linky can scan Czech SPD bank-payment QR codes, open them in a bank app, and ask trusted contacts to pay in exchange for sats.
- Chats can send end-to-end encrypted images with local caching and save/open actions.
- Bank-payment offers now show their progress and status in chat.
- Cashu token messages are recognized and presented more clearly.

### cs-CZ

- Linky umí načíst české bankovní QR platby SPD, otevřít je v bankovní aplikaci a požádat známé o zaplacení výměnou za saty.
- V chatu lze posílat koncově šifrované obrázky, lokálně je ukládat a znovu otevřít či stáhnout.
- Nabídky bankovní platby zobrazují v chatu svůj průběh a stav.
- Cashu tokeny ve zprávách se rozpoznávají a zobrazují přehledněji.

[unreleased]: https://github.com/hynek-jina/linky/compare/v26.9.5...HEAD
[26.9.5]: https://github.com/hynek-jina/linky/compare/v26.9.4...v26.9.5
[26.9.4]: https://github.com/hynek-jina/linky/compare/v26.9.3...v26.9.4
[26.9.3]: https://github.com/hynek-jina/linky/compare/v26.9.2...v26.9.3
[26.9.2]: https://github.com/hynek-jina/linky/compare/v26.9.1...v26.9.2
[26.9.1]: https://github.com/hynek-jina/linky/compare/v26.9.0...v26.9.1
[26.9.0]: https://github.com/hynek-jina/linky/compare/v26.8.5...v26.9.0
[26.8.5]: https://github.com/hynek-jina/linky/compare/v26.8.4...v26.8.5
[26.8.4]: https://github.com/hynek-jina/linky/compare/v26.8.3...v26.8.4
[26.8.3]: https://github.com/hynek-jina/linky/compare/v26.8.2...v26.8.3
[26.8.2]: https://github.com/hynek-jina/linky/compare/v26.8.1...v26.8.2
[26.8.1]: https://github.com/hynek-jina/linky/compare/v26.7.10...v26.8.1
[26.7.10]: https://github.com/hynek-jina/linky/compare/v26.7.9...v26.7.10
[26.7.9]: https://github.com/hynek-jina/linky/compare/v26.7.8...v26.7.9
[26.7.8]: https://github.com/hynek-jina/linky/compare/v26.7.7...v26.7.8
[26.7.7]: https://github.com/hynek-jina/linky/compare/v26.7.6...v26.7.7
[26.7.6]: https://github.com/hynek-jina/linky/compare/v26.7.5...v26.7.6
[26.7.5]: https://github.com/hynek-jina/linky/compare/v26.7.4...v26.7.5
[26.7.4]: https://github.com/hynek-jina/linky/compare/v26.7.3...v26.7.4
[26.7.3]: https://github.com/hynek-jina/linky/compare/v26.7.2...v26.7.3
[26.7.2]: https://github.com/hynek-jina/linky/compare/v26.7.1...v26.7.2
[26.7.1]: https://github.com/hynek-jina/linky/compare/v26.6.10...v26.7.1
