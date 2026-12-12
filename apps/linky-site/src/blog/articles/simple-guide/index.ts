import type { Article } from "../../article";
import { karelson } from "../../authors";

export const article: Article = {
  publishedOn: "2026-10-12",
  author: karelson,
  cover: "/blog/simple-guide/cover.jpg",
  translations: {
    en: {
      title: "A simple guide to using Linky",
      description:
        "How to install Linky, create an account, back up your keys, add a contact, write messages and send and receive bitcoin. Step by step, without the advanced features.",
      coverAlt: "Phones showing screens of the Linky app",
      body: `
This guide does not describe every feature of Linky, and even the features it does describe are not covered in full. It is written in the style of “how do I do this” and “how do I do that”, so that you can start using Linky as soon and as easily as possible. By the time you want the more advanced features and settings, you will probably be at a level where you no longer need a guide. The screenshots show the Czech app; the buttons are in the same places in every language.
## 1. Installation
### Android
Get Linky from [Google Play](https://play.google.com/store/apps/details?id=fit.linky.app). When searching, type “Linky.fit”; the word Linky alone turns up other apps too. If you use Zapstore, Linky is there as well. After installing, continue with part 2, Creating an account.
### iPhone
Linky is not in the App Store yet. On an iPhone you save and launch it as a web app (PWA). Open [app.linky.fit](https://app.linky.fit) in Safari, tap the Share button, choose Add to Home Screen and confirm with Add. A Linky icon appears on your home screen and the app then behaves like any other.
The same address, app.linky.fit, works in a browser on your computer. There is one account; your phone and your computer can use it at the same time.
## 2. Creating an account
You never have to enter a phone number or an e-mail address. Open Linky and tap Create a profile. Enter the name you want to go by in Linky and tap Continue. The next page, “How will others see you?”, already has an avatar generated for you. You can swap it with New avatar, Upload photo, or Take a photo right away. All of this can be changed later in the Profile tab, so feel free to tap Confirm profile. Linky opens in the Contacts tab.
@shot /blog/simple-guide/onboarding-welcome.png | The Linky welcome screen with the buttons Create a profile and I already have a profile | The welcome screen. Create a new account with Create a profile, or restore one with I already have a profile.
@shot /blog/simple-guide/onboarding-picture.png | The page How will others see you with an avatar and the buttons Upload photo, Take a photo and New avatar | You get an avatar right away. Upload a photo now, or any time later.
The button I already have a profile restores an account from its keys. We get to that in part 2.2.
### 2.1 The getting-started checklist
At the top of the Contacts page there is a checklist called Getting started, with your score, say Completed 1/8, and the task that is up next. You can use Linky right away; the tasks just walk you through the basics. The Show how button takes you step by step to the right place in the app. The first five tasks are the essentials:
- Add contact
- Send a message
- Receive bitcoin
- Back up keys
- Pay
The remaining three, registering your own Linky name, contact groups and setting up proxy payments, can wait until you have found your way around. The Android app has a ninth task, turning on the beacon, which lets contacts nearby see you.
@shot /blog/simple-guide/contacts-checklist.png | The Contacts tab with the Getting started checklist, a score of 1/8 and the task Send a message | The Getting started checklist on the Contacts page shows the task that is up next.
You can hide the checklist with the cross in the top right corner. The dismissal is saved to your account, so it will not come back after a restart or on another device. The full list of tasks is always available in Settings under Tutorial, and you can have any of them shown again there.
@shot /blog/simple-guide/tutorial.png | The Tutorial page in Settings with a list of eight tasks and Show how buttons | Tutorial in Settings: all the tasks in one place, each with a Show how button.
The most important task is backing up your keys, so that comes next.
### 2.2 Keys and their backup
Linky created your keys itself when you created your profile; there is nothing to generate. You need them in three situations: when you move your profile to another phone, when your current phone stops working, gets lost or stolen, and when you use Log out in Settings. Logging out deletes Linky’s data from the phone, and without the keys you cannot get back to the account, and so to your money. As long as you do not log out, you open Linky simply by tapping its icon.
The keys are in Settings, in the Security section under Master keys. They are 20 words. Show reveals them, Copy puts them on the clipboard, and Save to passwords hands them to the password manager on your phone, if you have one.
@shot /blog/simple-guide/master-keys.png | The Master keys page with twenty hidden words and the buttons Copy, Show and Save to passwords | Master keys in Settings. The words stay hidden until you tap Show.
To restore on another device, tap I already have a profile. Either paste all the words at once with Paste from clipboard, or type them into the twenty fields one by one; Linky checks each of them. The third and fourth word of a Linky backup are always “academic”; that is not a typo. The same steps open Linky on a second device, say your computer, and both devices then run side by side.
@shot /blog/simple-guide/onboarding-restore.png | The Welcome back page with the button Paste from clipboard and fields for 20 words | Restoring an account: paste the words from the clipboard, or type them one by one.
With a hardware wallet you must never store the keys (the seed) electronically, as text or as a photo, so that nobody unauthorised can get at them. In Linky the keys are generated on the phone, so storing them electronically, in a password manager for instance, does not make things much worse. The main thing is not to leave them only on the phone you are using now. If it gets damaged or lost, you would lose the ability to restore. We recommend also writing the keys down on paper and storing them, or using another, more durable backup.
Linky is not meant for storing large amounts; that is what hardware wallets are for. Keep only smaller sums in Linky, a few thousand, as much as you used to carry in your wallet. When you know you will be buying something pricier or going to an event where you will pay with bitcoin, top Linky up with more. That is why it matters less that your keys are stored electronically. If somebody unauthorised got hold of them, it would not be a fatal loss.
## 3. Wallet, contacts and messages
Linky is a bitcoin wallet, but you also send your contacts messages, photos and PDF files in it. At the bottom of the screen is a bar with the tabs Profile (your avatar), Contacts, Wallet, Proxy payments and Settings. Linky opens in the Contacts tab. We skip proxy payments in this guide; you will not need them at first.
Even though Linky is a wallet, we start with contacts, because you use them for payments too and for finishing the getting-started checklist.
### 3.1 Contacts
Contacts shows the people you message and pay in Linky. These are not the contacts with phone numbers from your phone; Linky does not read those. You add whoever you want to Linky. Each contact shows an avatar, a name, a time and a preview of the last message. Tapping a contact opens your conversation.
@demo contacts | The Contacts tab. The button in the bottom right adds a contact.
### 3.1.1 How to add a contact to Linky
In the bottom right there is a button with a person and a plus. It opens the Add contact page. At the top is a big Scan contact QR button, below it a search field, and at the bottom Suggestions: people nearby and new Linky users. Linky reminds you to add only trusted contacts you know in person.
@shot /blog/simple-guide/contact-new.png | The Add contact page with the button Scan contact QR, a search field and suggestions | Add contact. The quickest way is to scan the other person’s QR code.
When you are standing next to each other, scanning a QR code is the fastest. The other person opens their Profile tab, which shows their QR code, and you tap Scan contact QR. Or the other way round: show your profile and let them scan you.
@shot /blog/simple-guide/profile.png | The Profile tab with an avatar, a name, a QR code, the button Share profile and a Lightning address | The Profile tab. The other person scans the QR code; you send the link with Share profile.
When you are not together, start typing a name or nickname into the search field. Linky searches among people who use Linky or another client of the Nostr network, which Linky runs on. It often finds several people with the same name. When I typed “Petr”, it found six. You tell the right Petr by his avatar, and if that does not help, ask him. Next to the right name, tap Add and the contact is saved. Next to somebody you already have, the button says Open instead.
@shot /blog/simple-guide/contact-new-search.png | The Add contact page with search results for the name Hynek and Add buttons | Searching by name. Next to the person you found, tap Add.
Instead of a name, the same field also takes:
- An **npub**, a long string starting with npub1. It is the public identifier of an account, something like an account number, which the other person sends you. The icon on the right of the field pastes it from the clipboard.
- A **NIP-05**, a verified name in the form name@domain.com, if the other person has set one up.
- A **reserved name**, a name somebody has registered on linky.fit. Just type “alice”, for example.
- The **Lightning address** of someone who does not have Linky. Linky offers Save lightning address, and you can then send them money even though you will not be messaging.
When Linky finds nothing, it offers a Create contact button and you fill in the details by hand.
From a distance, the most convenient thing is a profile link. Every Linky user has a page at linky.fit/p/… and sends it from the Profile tab with Share profile. Whoever opens the link taps Open in Linky and has you in their contacts, with a greeting already typed.
@demo profile-open | Mia opens the profile link, taps Open in Linky and says hi to Dave.
### 3.1.2 Contact details, groups and deleting
When you tap the pencil in the top right of a conversation, the Edit contact page opens with the fields Name, Identifier, Lightning address and Group. As soon as you change something, a Save changes button appears at the bottom.
@shot /blog/simple-guide/contact-edit.png | The Edit contact page with the fields Name, Identifier, Lightning address and Group and a bin icon in the top right | Edit contact. The bin in the top right deletes the contact.
Change the name however you like; Linky shows it only to you. Better leave the identifier alone; it is the npub by which Linky recognises the contact. For Linky users the Lightning address has the form npub…@linky.fit. If the contact registers their own name, say pepa@linky.fit, you will see that address. In the Group field type Family, for instance, and confirm with Enter. Typing a new name creates the group, and in Contacts you can then filter by group. Tapping an existing group adds the contact to it.
The bin icon in the top right deletes the contact with one tap. Right after, an Undo button appears at the bottom in case you slipped. And if the deleted person writes to you again, the contact comes back on its own, so you will not miss the message.
### 3.2 Messages
To write to someone, tap their contact. The conversation opens with a Message field at the bottom. Next to it is the attachment button, which adds an image or a PDF. Careful: pick the attachment before you start typing. As soon as there is something in the field, the attachment button turns into Send. An image can be up to 20 MB, a PDF 2 MB.
When you tap a message, Linky offers a row of emoji for a reaction (the plus opens the whole emoji catalogue) and the actions Reply, Copy and Delete. Your own text messages also get Edit. Deleting applies to both sides; in place of the message, both you and the other person see only “Message deleted”.
@shot /blog/simple-guide/message-actions.png | The message actions menu with reactions and the items Reply, Edit, Copy and Delete | Tapping a message: reactions, Reply, Edit, Copy and Delete.
### 3.2.1 Payments between you and a contact
At the bottom of the conversation are the buttons Request and Pay. Whether Linky shows you euros or another currency, what gets sent is always sats, fractions of a bitcoin. You can still enter the amount in your currency, say 20 EUR, and Linky converts it. Tapping the amount switches between currencies. By default your local currency and sats are on; add more currencies in Settings under Units.
Request asks a contact to pay you. On the Pay to contact page, tap in the amount, optionally add a note, and tap Request. A Payment request with the amount appears in the conversation. The other person pays it with one tap, or declines it, and you see Declined next to the request.
@shot /blog/simple-guide/contact-request.png | The Pay to contact page with an amount, a number keypad and a Request button | A payment request. Tap in the amount on the keypad and tap Request.
@demo chat-request | A payment request in a conversation. The other person confirms it with one tap.
Pay sends a contact money. On the same Pay to contact page you see the recipient’s name, the available amount and a small icon next to the name. A bean means Cashu, a bolt means Lightning; tapping it switches between them. Do not worry about what Cashu and Lightning are for now; leave Cashu, it is simpler. Tap in the amount, tap Pay, and that is it. You do of course need enough funds in Linky; otherwise the Pay button is greyed out.
@demo chat-payment | A payment to a contact arrives in the conversation as a message.
### 3.3 Wallet
In the Wallet tab you see in the middle how much money you have. Tapping the amount switches currencies. Below it are the buttons Receive and Send and the link Show transactions. In the Wallet you send money into Linky, receive payments even from people who do not have Linky (they should fix that soon), and pay for goods and services.
@demo wallet | The Wallet tab: balance, Receive, Send and transactions.
### 3.3.1 Receiving money
Tap Receive and the Top-up your account page appears. Tap in the amount you want to receive, switching currencies by tapping the amount, and tap Show top-up invoice. An invoice is simply a request for a payment of a given amount; that is what it is called in bitcoin.
@shot /blog/simple-guide/topup.png | The Top-up your account page with an amount, a keypad and the buttons Show top-up invoice, Any amount and Paste | Top-up your account. Tap in the amount and have the invoice shown.
The Top-up invoice page shows the amount, a line Mint: cashu.cz (do not worry about the mint for now; it is the service that holds your sats in Linky) and a QR code with the payment details. If the payer is with you, show it to them; they scan it into their wallet and confirm the payment. The money arrives in your Linky practically immediately. If the payer is not with you, use the Copy button under the QR code. Then paste the invoice as text into whichever app you both use, Signal or e-mail for instance.
@shot /blog/simple-guide/topup-invoice.png | The Top-up invoice page with an amount, the mint cashu.cz, a QR code and a Copy button | The top-up invoice. Show the QR code to the payer, or copy the invoice and send it.
What exactly goes into the QR code is set by Receive method in Settings, in the Payments section. The options are:
- **Lightning**: a regular Lightning invoice. Any bitcoin wallet with Lightning support pays it.
- **Cashu**: a request for wallets that speak Cashu. The payment arrives directly as Cashu, with no Lightning fees.
- **Universal**: both in one QR code. The payer’s wallet picks whichever it supports. That is why it is the default; leave it.
To top up Linky yourself, the steps are the same. Create an invoice and pay it from another wallet. If that wallet is on another phone, show it the QR code. If it is on the same phone or on your computer, copy the invoice and paste it into the other wallet.
The Any amount button shows the QR code of your Lightning address. Anybody can send any amount they choose to it, repeatedly too, and you do not have to create an invoice each time. The Paste button pastes from the clipboard either an amount or straight away an invoice or a Cashu token someone sent you.
@shot /blog/simple-guide/topup-no-amount.png | The Receive any amount page with a QR code and a Lightning address | Any amount: the QR code of your Lightning address, to which anybody can send as much as they like.
### 3.3.2 Sending money
Tap Send. A QR code scanner opens, with Type recipient below it and the buttons Paste, Issue and Gallery. Most of the time you simply point the phone at a merchant’s or a friend’s QR code, Linky reads it, shows the amount and you confirm.
@shot /blog/simple-guide/send-scan.png | The Send page with a QR code scanner, the item Type recipient and the buttons Paste, Issue and Gallery | Send. The scanner reads a QR code; the buttons below handle the other cases.
- **Type recipient** is for when someone sent you an invoice as text. Paste a Lightning address, an invoice, an LNURL or a Cashu request into the field. When you start typing a name, Linky suggests matching contacts.
- **Paste** does the same straight from the clipboard. Copy the invoice or address from the message, tap Paste, and done.
- **Gallery** reads a QR code from a saved image, a screenshot for instance.
- **Issue** creates a Cashu token, sats as text or a QR code. It is handy for someone who does not have a wallet yet. Send it to them with any app, and Linky helps them claim the token.
@shot /blog/simple-guide/manual-pay.png | The Send page with a Recipient field for a Lightning address, an invoice, an LNURL or a Cashu request | Typing the recipient. The field takes a Lightning address, an invoice, an LNURL or a Cashu request.
@demo token-share | Send an issued token with any app, even to someone without Linky.
## What next
This is enough to add your first contacts, top up a little and start paying. The rest, proxy payments, recurring payments or your own Linky name, you will discover when you need it; the Tutorial in Settings leads you there. And when something does not work, write to the authors directly in Linky: Settings has a Feedback item.`,
    },
    cs: {
      title: "Jednoduchý návod na používání Linky",
      description:
        "Jak si Linky nainstalovat, založit účet, zálohovat klíče, přidat kontakt, psát zprávy a posílat i přijímat bitcoin. Krok za krokem, bez složitých funkcí.",
      coverAlt: "Telefony s obrazovkami aplikace Linky",
      body: `
V tomto návodu nejsou popsány všechny funkce Linky a ani u těch popsaných nenajdete všechny možnosti. Je psán stylem „jak udělám tohle“ a „jak mám udělat tamto“, abyste mohli Linky začít používat co nejdříve a co nejsnáze. Až budete chtít složitější funkce a nastavení, patrně už budete na takové úrovni, že k tomu žádný návod nepotřebujete.
## 1. Instalace
### Android
Linky si stáhnete z [Google Play](https://play.google.com/store/apps/details?id=fit.linky.app). Při hledání zadejte „Linky.fit“, samotné slovo Linky najde i jiné aplikace. Kdo používá Zapstore, najde Linky i tam. Po instalaci přejděte na část 2, Vytvoření účtu.
### iPhone
V App Store Linky zatím není. Na iPhonu ji uložíte a spouštíte jako webovou aplikaci (PWA). V Safari otevřete [app.linky.fit](https://app.linky.fit), klepnete na tlačítko Sdílet, v nabídce vyberete Přidat na plochu a potvrdíte tlačítkem Přidat. Na ploše se objeví ikona Linky a aplikace se pak chová jako každá jiná.
Stejná adresa app.linky.fit funguje i v prohlížeči na počítači. Účet je jeden, telefon i počítač ho mohou používat zároveň.
## 2. Vytvoření účtu
Nikam nemusíte zadávat telefonní číslo ani e-mail. Spustíte Linky a klepnete na Vytvořit profil. Zadáte jméno, pod kterým chcete v Linky vystupovat, a klepnete na Pokračovat. Na další stránce „Jak tě uvidí ostatní?“ už máte vygenerovaný avatar. Můžete si ho vyměnit tlačítkem Nový avatar, Nahrát fotku nebo se rovnou Vyfotit. Všechno se dá změnit i později v záložce Profil, takže klidně klepněte na Potvrdit profil. Linky se otevře v záložce Kontakty.
@shot /blog/simple-guide/onboarding-welcome.png | Úvodní obrazovka Linky s tlačítky Vytvořit profil a Už mám profil | Úvodní obrazovka. Nový účet založíte tlačítkem Vytvořit profil, existující obnovíte přes Už mám profil.
@shot /blog/simple-guide/onboarding-picture.png | Stránka Jak tě uvidí ostatní s avatarem a tlačítky Nahrát fotku, Vyfotit se a Nový avatar | Avatar máte vygenerovaný hned. Fotku můžete nahrát teď, nebo kdykoli později.
Tlačítko Už mám profil slouží k obnovení účtu z klíčů. K tomu se dostaneme v části 2.2.
### 2.1 Úvodní checklist
Nahoře na stránce Kontakty se zobrazuje checklist Začínáme s vaším skóre, třeba Splněno 1/8, a dalším úkolem, který je na řadě. Linky můžete používat hned, úkoly vás jen provedou základními funkcemi. Tlačítko Ukázat vás krok za krokem dovede na správné místo v aplikaci. Prvních pět úkolů jsou základy:
- Přidat kontakt
- Poslat zprávu
- Přijmout bitcoin
- Zálohovat klíče
- Zaplatit
Zbylé tři, registrace vlastního Linky jména, skupiny kontaktů a nastavení proxy plateb, počkají, až se rozkoukáte. V aplikaci pro Android je ještě devátý úkol, zapnutí majáku, díky kterému vás uvidí kontakty v okolí.
@shot /blog/simple-guide/contacts-checklist.png | Záložka Kontakty s checklistem Začínáme, skóre 1/8 a úkolem Poslat zprávu | Checklist Začínáme na stránce Kontakty ukazuje úkol, který je na řadě.
Checklist můžete skrýt křížkem vpravo nahoře. Skrytí se uloží do vašeho účtu, takže se už neobjeví ani po novém spuštění, ani na jiném zařízení. Celý seznam úkolů najdete kdykoli v Nastavení pod položkou Tutoriál a každý z nich si tam můžete nechat znovu ukázat.
@shot /blog/simple-guide/tutorial.png | Stránka Tutoriál v Nastavení se seznamem osmi úkolů a tlačítky Ukázat | Tutoriál v Nastavení: všechny úkoly pohromadě, každý s tlačítkem Ukázat.
Nejdůležitější úkol je zálohování klíčů, proto je tu hned další část.
### 2.2 Klíče a jejich záloha
Klíče Linky vytvořila sama při založení profilu, nic generovat nemusíte. Potřebujete je ve třech situacích: když přenášíte profil na jiný telefon, když současný telefon přestane fungovat, ztratíte ho nebo vám ho někdo ukradne, a když v Nastavení použijete Odhlásit se. Odhlášení smaže data Linky z telefonu a bez klíčů se k účtu, a tedy i k penězům, nedostanete. Pokud se neodhlásíte, Linky spouštíte jen klepnutím na její ikonu.
Klíče najdete v Nastavení, v sekci Zabezpečení pod položkou Hlavní klíče. Je to 20 slov. Tlačítkem Zobrazit si je ukážete, Kopírovat je dáte do schránky a Uložit do hesel je předáte správci hesel v telefonu, pokud ho máte.
@shot /blog/simple-guide/master-keys.png | Stránka Hlavní klíče s dvaceti skrytými slovy a tlačítky Kopírovat, Zobrazit a Uložit do hesel | Hlavní klíče v Nastavení. Dokud neklepnete na Zobrazit, zůstávají slova skrytá.
Při obnově na jiném zařízení klepnete na Už mám profil. Buď slova vložíte najednou tlačítkem Vložit ze schránky, nebo je vypíšete do dvaceti políček jedno po druhém, Linky každé zkontroluje. Třetí a čtvrté slovo je v záloze Linky vždy „academic“, není to překlep. Stejným postupem si Linky otevřete na druhém zařízení, třeba na počítači, a obě zařízení pak běží současně.
@shot /blog/simple-guide/onboarding-restore.png | Stránka Vítej zpět s tlačítkem Vložit ze schránky a políčky pro 20 slov | Obnova účtu: slova vložíte ze schránky, nebo je vypíšete po jednom.
U hardwarové peněženky si klíče (seed) nesmíte uložit elektronicky, jako text nebo fotku, aby je nikdo nepovolaný nemohl zjistit. V Linky jsou klíče vygenerované v telefonu, takže když si je uložíte elektronicky, třeba do správce hesel, už to tím moc nezhoršíte. Hlavně je nenechávejte jenom v telefonu, který teď používáte. Při jeho poškození nebo ztrátě byste o možnost obnovy přišli. Doporučujeme si klíče i opsat na papír a uložit, nebo použít jinou, odolnější zálohu.
Linky nemá sloužit k uložení velkých částek, na to jsou hardwarové peněženky. Do Linky vkládejte jen menší množství peněz, pár tisíc, tolik, kolik jste byli zvyklí nosit v peněžence. Když víte, že budete kupovat něco dražšího nebo jedete na akci, kde budete platit bitcoinem, nabijte si Linky vyšší částkou. Proto tolik nevadí, že klíče máte uložené elektronicky. Pokud by je někdo nepovolaný zjistil, nebude to fatální ztráta.
## 3. Peněženka, kontakty a zprávy
Linky je bitcoinová peněženka, ale svým kontaktům v ní posíláte i zprávy, fotky a PDF soubory. Dole na obrazovce je lišta se záložkami Profil (váš avatar), Kontakty, Peněženka, Proxy platby a Nastavení. Linky se otevírá v záložce Kontakty. Proxy platby v tomto návodu přeskočíme, na začátek je nebudete potřebovat.
I když je Linky peněženka, začneme kontakty, protože je budete používat i pro platby a pro dokončení úvodního checklistu.
### 3.1 Kontakty
V Kontaktech vidíte lidi, se kterými si v Linky píšete a platíte. Nejsou to kontakty s telefonními čísly z vašeho telefonu, ty Linky nečte. Koho chcete, toho si do Linky přidáte. U každého kontaktu je avatar, jméno, čas a náhled poslední zprávy. Klepnutím na kontakt otevřete vaši společnou konverzaci.
@demo contacts | Záložka Kontakty. Vpravo dole je tlačítko pro přidání kontaktu.
### 3.1.1 Jak si do Linky přidat kontakt
Vpravo dole je tlačítko s panáčkem a plusem. Otevře stránku Přidat kontakt. Nahoře je velké tlačítko Načíst QR kontaktu, pod ním vyhledávací pole a dole Návrhy: lidé v okolí a noví uživatelé Linky. Linky vám připomene, abyste si přidávali jen důvěryhodné kontakty, které osobně znáte.
@shot /blog/simple-guide/contact-new.png | Stránka Přidat kontakt s tlačítkem Načíst QR kontaktu, vyhledávacím polem a návrhy | Přidat kontakt. Nejrychlejší je naskenovat QR kód druhého člověka.
Když stojíte vedle sebe, je nejrychlejší naskenovat QR kód. Druhý si otevře záložku Profil, kde má svůj QR kód, a vy klepnete na Načíst QR kontaktu. Nebo naopak: ukážete svůj profil a necháte se naskenovat.
@shot /blog/simple-guide/profile.png | Záložka Profil s avatarem, jménem, QR kódem, tlačítkem Sdílet profil a Lightning adresou | Záložka Profil. QR kód naskenuje druhá strana, odkaz pošlete tlačítkem Sdílet profil.
Když u sebe nejste, začněte do vyhledávacího pole psát jméno nebo přezdívku. Linky hledá mezi lidmi, kteří mají Linky nebo jiného klienta sítě Nostr, na které Linky běží. Často najde víc lidí stejného jména. Když jsem zadal „Petr“, našlo jich šest. Správného Petra poznáte podle avataru, a když ne, zeptejte se ho. U správného jména klepnete na Přidat a kontakt se uloží. U někoho, koho už máte, je místo toho Otevřít.
@shot /blog/simple-guide/contact-new-search.png | Stránka Přidat kontakt s výsledky hledání jména Hynek a tlačítky Přidat | Hledání podle jména. U nalezeného člověka klepnete na Přidat.
Do stejného pole můžete místo jména vložit i:
- **npub**, dlouhý řetězec začínající na npub1. Je to veřejný identifikátor účtu, něco jako číslo účtu, které vám druhý pošle. Ikona vpravo v poli ho vloží ze schránky.
- **NIP-05**, ověřené jméno ve tvaru jmeno@domena.cz, pokud si ho druhý zařídil.
- **Rezervované jméno**, tedy jméno, které si někdo zaregistroval na linky.fit. Stačí napsat třeba „alice“.
- **Lightning adresu** člověka, který Linky nemá. Linky nabídne Uložit lightning adresu a vy mu pak můžete posílat peníze, i když si nebudete psát.
Když Linky nic nenajde, nabídne tlačítko Vytvořit kontakt a údaje vyplníte ručně.
Na dálku je nejpohodlnější odkaz na profil. Každý uživatel Linky má stránku linky.fit/p/… a pošle ji ze záložky Profil tlačítkem Sdílet profil. Kdo odkaz otevře, klepne na Otevřít v Linky a má vás v kontaktech i s rozepsaným pozdravem.
@demo profile-open | Mia otevře odkaz na profil, klepne na Otevřít v Linky a pozdraví Davea.
### 3.1.2 Údaje kontaktu, skupiny a mazání
Když v konverzaci klepnete vpravo nahoře na tužku, otevře se stránka Úprava kontaktu s poli Jméno, Identifikátor, Lightning adresa a Skupina. Jakmile něco změníte, objeví se dole tlačítko Uložit změny.
@shot /blog/simple-guide/contact-edit.png | Stránka Úprava kontaktu s poli Jméno, Identifikátor, Lightning adresa a Skupina a ikonou koše vpravo nahoře | Úprava kontaktu. Koš vpravo nahoře kontakt smaže.
Jméno si upravte, jak chcete, Linky ho ukazuje jen vám. Identifikátor raději neměňte, je to npub, podle kterého Linky kontakt pozná. Lightning adresa je u uživatelů Linky ve tvaru npub…@linky.fit. Pokud si kontakt zaregistruje vlastní jméno, třeba pepa@linky.fit, uvidíte tuto adresu. Do pole Skupina napište třeba Rodina a potvrďte Enterem. Zapsáním nového jména skupina vznikne a v Kontaktech pak můžete podle skupin filtrovat. Klepnutím na existující skupinu do ní kontakt přidáte.
Ikona koše vpravo nahoře kontakt smaže jedním klepnutím. Hned potom se dole objeví Vrátit zpět, kdybyste se spletli. A když vám smazaný člověk znovu napíše, kontakt se vrátí sám, takže o zprávu nepřijdete.
### 3.2 Zprávy
Když chcete někomu napsat, klepněte na jeho kontakt. Otevře se konverzace a dole je pole Zpráva. Vedle něj je tlačítko pro přílohu, kterým přidáte obrázek nebo PDF. Pozor, přílohu vyberte dřív, než začnete psát. Jakmile v poli něco je, tlačítko pro přílohu se změní na Odeslat. Obrázek může mít až 20 MB, PDF 2 MB.
Když na zprávu klepnete, nabídne Linky řadu smajlíků pro reakci (plus otevře celý katalog emoji) a akce Odpovědět, Kopírovat a Smazat. U vlastní textové zprávy přibude Upravit. Smazání platí pro obě strany, místo zprávy zůstane u vás i u protistrany jen „Zpráva byla smazána“.
@shot /blog/simple-guide/message-actions.png | Nabídka akcí zprávy s reakcemi a položkami Odpovědět, Upravit, Kopírovat a Smazat | Klepnutí na zprávu: reakce, Odpovědět, Upravit, Kopírovat a Smazat.
### 3.2.1 Platby mezi vámi a kontaktem
Dole v konverzaci jsou tlačítka Požádat a Zaplatit. Ať v Linky vidíte koruny nebo jinou měnu, posílají se vždy saty, tedy zlomky bitcoinu. Částku ale můžete zadávat v korunách, třeba 500 Kč, a Linky ji přepočte. Klepáním na částku přepínáte mezi měnami. V prvotním nastavení jsou zapnuté Kč a saty, další měny si přidáte v Nastavení pod položkou Jednotky.
Tlačítkem Požádat vyzvete kontakt, aby vám zaplatil. Na stránce Platba na kontakt naťukáte částku, případně přidáte popisek, a klepnete na Požádat. V konverzaci se objeví Žádost o platbu s částkou. Druhá strana ji jedním klepnutím zaplatí, nebo ji odmítne a u žádosti uvidíte Odmítnuto.
@shot /blog/simple-guide/contact-request.png | Stránka Platba na kontakt s částkou 500 Kč, číselnou klávesnicí a tlačítkem Požádat | Žádost o platbu. Částku naťukáte na klávesnici a klepnete na Požádat.
@demo chat-request | Žádost o platbu v konverzaci. Druhá strana ji potvrdí jedním klepnutím.
Tlačítkem Zaplatit kontaktu pošlete peníze. Na stejné stránce Platba na kontakt vidíte jméno příjemce, dostupnou částku a vedle jména malou ikonu. Fazole znamená Cashu, blesk Lightning, klepnutím mezi nimi přepínáte. Co je Cashu a co Lightning teď neřešte, nechte Cashu, je to jednodušší. Naťukáte částku, klepnete na Zaplatit a hotovo. Samozřejmě musíte mít v Linky dost prostředků, jinak je tlačítko Zaplatit šedé.
@demo chat-payment | Platba kontaktu dorazí do konverzace jako zpráva.
### 3.3 Peněženka
V záložce Peněženka vidíte uprostřed, kolik máte peněz. Klepáním na částku přepínáte měny. Pod ní jsou tlačítka Přijmout a Odeslat a odkaz Ukázat transakce. V Peněžence si do Linky posíláte peníze, přijímáte platby i od lidí, kteří Linky nemají (ti by to měli co nejdříve napravit), a platíte za zboží nebo služby.
@demo wallet | Záložka Peněženka: zůstatek, Přijmout, Odeslat a transakce.
### 3.3.1 Přijmout peníze
Klepnete na Přijmout a objeví se stránka Dobít účet. Naťukáte částku, kterou chcete dostat, klepáním na ni přepínáte měny, a klepnete na Zobrazit fakturu pro dobití. Faktura je prostě žádost o platbu s částkou, tak se tomu u bitcoinu říká.
@shot /blog/simple-guide/topup.png | Stránka Dobít účet s částkou 500 Kč, klávesnicí a tlačítky Zobrazit fakturu pro dobití, Bez částky a Vložit | Dobít účet. Naťukáte částku a necháte si zobrazit fakturu.
Zobrazí se stránka Faktura pro dobití s částkou, řádkem Mint: cashu.cz (mint teď neřešte, je to služba, která vám saty v Linky drží) a QR kódem s údaji platby. Pokud je plátce u vás, ukažte mu ho, on si ho načte do své peněženky a potvrdí platbu. Peníze vám do Linky přijdou prakticky ihned. Pokud plátce u vás není, použijte tlačítko Kopírovat pod QR kódem. Fakturu jako text pak vložíte do jakékoli aplikace, kterou spolu používáte, třeba do Signalu nebo e-mailu.
@shot /blog/simple-guide/topup-invoice.png | Stránka Faktura pro dobití s částkou, mintem cashu.cz, QR kódem a tlačítkem Kopírovat | Faktura pro dobití. QR kód ukážete plátci, nebo fakturu zkopírujete a pošlete.
Co přesně je v QR kódu, určuje Způsob přijímání v Nastavení, v sekci Platby. Na výběr je:
- **Lightning**: běžná Lightning faktura. Zaplatí ji jakákoli bitcoinová peněženka s podporou Lightning.
- **Cashu**: žádost pro peněženky, které umí Cashu. Platba dorazí přímo jako Cashu, bez Lightning poplatků.
- **Univerzální**: obojí v jednom QR kódu. Peněženka plátce si vybere, co umí. Proto je přednastavený, nechte ho.
Když chcete Linky dobít sami sobě, postup je stejný. Vytvoříte si fakturu a zaplatíte ji z jiné peněženky. Pokud ji máte v jiném telefonu, ukažte jí QR kód. Pokud ji máte ve stejném telefonu nebo na počítači, fakturu zkopírujte a do druhé peněženky vložte.
Tlačítko Bez částky zobrazí QR kód vaší Lightning adresy. Na ni vám může kdokoli poslat libovolnou částku podle svého uvážení, i opakovaně, a vy nemusíte pokaždé vytvářet fakturu. Tlačítko Vložit vloží ze schránky buď částku, nebo rovnou fakturu či Cashu token, který vám někdo poslal.
@shot /blog/simple-guide/topup-no-amount.png | Stránka Přijmout libovolnou částku s QR kódem a Lightning adresou | Bez částky: QR kód vaší Lightning adresy, na kterou vám kdokoli pošle, kolik chce.
### 3.3.2 Odeslat peníze
Klepněte na Odeslat. Otevře se skener QR kódů a pod ním Zadat příjemce ručně a tlačítka Vložit, Emitovat a Galerie. Nejčastěji prostě namíříte telefon na QR kód obchodníka nebo kamaráda, Linky ho načte, ukáže částku a vy potvrdíte.
@shot /blog/simple-guide/send-scan.png | Stránka Odeslat se skenerem QR kódů, položkou Zadat příjemce ručně a tlačítky Vložit, Emitovat a Galerie | Odeslat. Skener načte QR kód, tlačítka pod ním řeší ostatní případy.
- **Zadat příjemce ručně** použijete, když vám někdo poslal fakturu jako text. Do pole vložíte Lightning adresu, fakturu, LNURL nebo Cashu request. Když začnete psát jméno, Linky nabídne shodné kontakty.
- **Vložit** udělá totéž rovnou se schránkou. Fakturu nebo adresu zkopírujete ze zprávy, klepnete na Vložit a je to.
- **Galerie** načte QR kód z uloženého obrázku, třeba ze screenshotu.
- **Emitovat** vytvoří Cashu token, tedy saty jako text nebo QR kód. Hodí se pro někoho, kdo ještě žádnou peněženku nemá. Pošlete mu ho jakoukoli aplikací a Linky mu pomůže token převzít.
@shot /blog/simple-guide/manual-pay.png | Stránka Odeslat s polem Příjemce pro Lightning adresu, fakturu, LNURL nebo Cashu request | Ruční zadání příjemce. Pole přijme Lightning adresu, fakturu, LNURL i Cashu request.
@demo token-share | Emitovaný token pošlete jakoukoli aplikací i člověku bez Linky.
## Co dál
Tohle vám stačí na to, abyste si přidali první kontakty, dobili pár tisíc a začali platit. Zbytek, proxy platby, pravidelné platby nebo vlastní Linky jméno, objevíte, až ho budete potřebovat, Tutoriál v Nastavení vás k tomu dovede. A když něco nebude fungovat, napište autorům přímo v Linky: v Nastavení je položka Zpětná vazba.`,
    },
    de: {
      title: "Eine einfache Anleitung für Linky",
      description:
        "Wie Sie Linky installieren, ein Konto anlegen, die Schlüssel sichern, einen Kontakt hinzufügen, Nachrichten schreiben und Bitcoin senden und empfangen. Schritt für Schritt, ohne die komplexen Funktionen.",
      coverAlt: "Telefone mit Bildschirmen der Linky-App",
      body: `
Diese Anleitung beschreibt nicht alle Funktionen von Linky, und auch bei den beschriebenen nicht alle Möglichkeiten. Sie ist im Stil von „Wie mache ich das?“ und „Wie geht jenes?“ geschrieben, damit Sie Linky so schnell und so einfach wie möglich benutzen können. Wenn Sie die komplexeren Funktionen und Einstellungen wollen, sind Sie vermutlich schon so weit, dass Sie keine Anleitung mehr brauchen. Die Screenshots zeigen die tschechische App; die Schaltflächen sitzen in jeder Sprache an derselben Stelle.
## 1. Installation
### Android
Laden Sie Linky aus [Google Play](https://play.google.com/store/apps/details?id=fit.linky.app) herunter. Geben Sie bei der Suche „Linky.fit“ ein; das Wort Linky allein findet auch andere Apps. Wer Zapstore nutzt, findet Linky auch dort. Nach der Installation geht es mit Teil 2, Konto anlegen, weiter.
### iPhone
Im App Store gibt es Linky noch nicht. Auf dem iPhone speichern und starten Sie es als Web-App (PWA). Öffnen Sie in Safari [app.linky.fit](https://app.linky.fit), tippen Sie auf Teilen, wählen Sie Zum Home-Bildschirm und bestätigen Sie mit Hinzufügen. Auf dem Home-Bildschirm erscheint ein Linky-Symbol, und die App verhält sich dann wie jede andere.
Dieselbe Adresse app.linky.fit funktioniert auch im Browser am Computer. Es gibt ein Konto; Telefon und Computer können es gleichzeitig nutzen.
## 2. Konto anlegen
Sie müssen nirgends eine Telefonnummer oder E-Mail-Adresse eingeben. Öffnen Sie Linky und tippen Sie auf Profil erstellen. Geben Sie den Namen ein, unter dem Sie in Linky auftreten wollen, und tippen Sie auf Weiter. Auf der nächsten Seite „Wie sehen dich die anderen?“ ist schon ein Avatar für Sie erzeugt. Sie können ihn mit Neuer Avatar tauschen, ein Foto hochladen oder gleich ein Foto aufnehmen. All das lässt sich später im Tab Profil ändern, tippen Sie also ruhig auf Profil bestätigen. Linky öffnet sich im Tab Kontakte.
@shot /blog/simple-guide/onboarding-welcome.png | Der Startbildschirm von Linky mit den Schaltflächen Profil erstellen und Ich habe schon ein Profil | Der Startbildschirm. Ein neues Konto legen Sie mit Profil erstellen an, ein bestehendes stellen Sie mit Ich habe schon ein Profil wieder her.
@shot /blog/simple-guide/onboarding-picture.png | Die Seite Wie sehen dich die anderen mit einem Avatar und den Schaltflächen Foto hochladen, Foto aufnehmen und Neuer Avatar | Einen Avatar haben Sie sofort. Ein Foto können Sie jetzt hochladen oder jederzeit später.
Die Schaltfläche Ich habe schon ein Profil stellt ein Konto aus seinen Schlüsseln wieder her. Dazu kommen wir in Teil 2.2.
### 2.1 Die Checkliste für den Einstieg
Oben auf der Seite Kontakte steht die Checkliste Erste Schritte mit Ihrem Stand, etwa 1/8 abgeschlossen, und der Aufgabe, die als Nächstes dran ist. Sie können Linky sofort benutzen; die Aufgaben führen Sie nur durch die Grundfunktionen. Die Schaltfläche Anleitung anzeigen bringt Sie Schritt für Schritt an die richtige Stelle in der App. Die ersten fünf Aufgaben sind die Grundlagen:
- Kontakt hinzufügen
- Nachricht senden
- Bitcoin empfangen
- Schlüssel sichern
- Bezahlen
Die übrigen drei, einen eigenen Linky-Namen registrieren, Kontaktgruppen und Proxy-Zahlungen einrichten, können warten, bis Sie sich zurechtfinden. In der Android-App gibt es noch eine neunte Aufgabe, das Einschalten des Beacons, mit dem Kontakte in der Nähe Sie sehen.
@shot /blog/simple-guide/contacts-checklist.png | Der Tab Kontakte mit der Checkliste Erste Schritte, dem Stand 1/8 und der Aufgabe Nachricht senden | Die Checkliste Erste Schritte auf der Seite Kontakte zeigt die Aufgabe, die als Nächstes dran ist.
Die Checkliste können Sie mit dem Kreuz oben rechts ausblenden. Das wird in Ihrem Konto gespeichert, sie kommt also weder nach einem Neustart noch auf einem anderen Gerät zurück. Die vollständige Liste der Aufgaben finden Sie jederzeit in den Einstellungen unter Anleitung, und dort können Sie sich jede erneut zeigen lassen.
@shot /blog/simple-guide/tutorial.png | Die Seite Anleitung in den Einstellungen mit einer Liste von acht Aufgaben und Schaltflächen Anleitung anzeigen | Anleitung in den Einstellungen: alle Aufgaben auf einen Blick, jede mit einer Schaltfläche Anleitung anzeigen.
Die wichtigste Aufgabe ist das Sichern der Schlüssel, deshalb kommt sie gleich als Nächstes.
### 2.2 Schlüssel und ihre Sicherung
Die Schlüssel hat Linky beim Anlegen des Profils selbst erzeugt; Sie müssen nichts generieren. Sie brauchen sie in drei Situationen: wenn Sie Ihr Profil auf ein anderes Telefon übertragen, wenn Ihr jetziges Telefon kaputtgeht, verloren geht oder gestohlen wird, und wenn Sie in den Einstellungen Abmelden benutzen. Das Abmelden löscht die Daten von Linky vom Telefon, und ohne Schlüssel kommen Sie nicht mehr an das Konto und damit an Ihr Geld. Solange Sie sich nicht abmelden, starten Sie Linky einfach mit einem Tipp auf das Symbol.
Die Schlüssel finden Sie in den Einstellungen im Abschnitt Sicherheit unter Hauptschlüssel. Es sind 20 Wörter. Anzeigen zeigt sie, Kopieren legt sie in die Zwischenablage, und In Passwörtern speichern übergibt sie dem Passwort-Manager auf Ihrem Telefon, falls Sie einen haben.
@shot /blog/simple-guide/master-keys.png | Die Seite Hauptschlüssel mit zwanzig verdeckten Wörtern und den Schaltflächen Kopieren, Anzeigen und In Passwörtern speichern | Hauptschlüssel in den Einstellungen. Die Wörter bleiben verdeckt, bis Sie auf Anzeigen tippen.
Zum Wiederherstellen auf einem anderen Gerät tippen Sie auf Ich habe schon ein Profil. Entweder fügen Sie alle Wörter auf einmal mit Aus Zwischenablage einfügen ein, oder Sie tippen sie eines nach dem anderen in die zwanzig Felder; Linky prüft jedes davon. Das dritte und vierte Wort einer Linky-Sicherung ist immer „academic“, das ist kein Tippfehler. Mit denselben Schritten öffnen Sie Linky auf einem zweiten Gerät, etwa dem Computer, und beide Geräte laufen dann nebeneinander.
@shot /blog/simple-guide/onboarding-restore.png | Die Seite Willkommen zurück mit der Schaltfläche Aus Zwischenablage einfügen und Feldern für 20 Wörter | Konto wiederherstellen: die Wörter aus der Zwischenablage einfügen oder einzeln eintippen.
Bei einer Hardware-Wallet dürfen Sie die Schlüssel (den Seed) niemals elektronisch speichern, weder als Text noch als Foto, damit kein Unbefugter an sie herankommt. In Linky werden die Schlüssel auf dem Telefon erzeugt; wenn Sie sie elektronisch speichern, etwa im Passwort-Manager, machen Sie es damit nicht viel schlimmer. Lassen Sie sie vor allem nicht nur auf dem Telefon, das Sie gerade benutzen. Bei Beschädigung oder Verlust wäre die Wiederherstellung verloren. Wir empfehlen, die Schlüssel zusätzlich auf Papier zu schreiben und aufzubewahren oder eine andere, haltbarere Sicherung zu verwenden.
Linky ist nicht dafür gedacht, große Beträge aufzubewahren; dafür gibt es Hardware-Wallets. Legen Sie in Linky nur kleinere Summen ab, ein paar hundert Euro, so viel, wie Sie früher im Portemonnaie hatten. Wenn Sie wissen, dass Sie etwas Teureres kaufen oder zu einer Veranstaltung fahren, wo Sie mit Bitcoin zahlen, laden Sie Linky mit mehr auf. Deshalb stört es weniger, dass die Schlüssel elektronisch gespeichert sind. Käme ein Unbefugter an sie heran, wäre das kein fataler Verlust.
## 3. Wallet, Kontakte und Nachrichten
Linky ist eine Bitcoin-Wallet, aber Sie schicken Ihren Kontakten darin auch Nachrichten, Fotos und PDF-Dateien. Unten auf dem Bildschirm ist eine Leiste mit den Tabs Profil (Ihr Avatar), Kontakte, Wallet, Proxy-Zahlungen und Einstellungen. Linky öffnet sich im Tab Kontakte. Proxy-Zahlungen überspringen wir in dieser Anleitung; am Anfang brauchen Sie sie nicht.
Auch wenn Linky eine Wallet ist, beginnen wir mit den Kontakten, denn Sie brauchen sie auch für Zahlungen und für das Abschließen der Checkliste.
### 3.1 Kontakte
Unter Kontakte sehen Sie die Leute, mit denen Sie in Linky schreiben und bezahlen. Das sind nicht die Kontakte mit Telefonnummern aus Ihrem Telefon; die liest Linky nicht. Wen Sie wollen, den fügen Sie in Linky hinzu. Bei jedem Kontakt stehen Avatar, Name, Uhrzeit und eine Vorschau der letzten Nachricht. Ein Tipp auf den Kontakt öffnet Ihre gemeinsame Unterhaltung.
@demo contacts | Der Tab Kontakte. Unten rechts ist die Schaltfläche zum Hinzufügen eines Kontakts.
### 3.1.1 Einen Kontakt in Linky hinzufügen
Unten rechts ist eine Schaltfläche mit einer Figur und einem Plus. Sie öffnet die Seite Kontakt hinzufügen. Oben steht die große Schaltfläche Kontakt-QR scannen, darunter ein Suchfeld und unten Vorschläge: Leute in der Nähe und neue Linky-Nutzer. Linky erinnert Sie daran, nur vertrauenswürdige Kontakte hinzuzufügen, die Sie persönlich kennen.
@shot /blog/simple-guide/contact-new.png | Die Seite Kontakt hinzufügen mit der Schaltfläche Kontakt-QR scannen, einem Suchfeld und Vorschlägen | Kontakt hinzufügen. Am schnellsten geht es, den QR-Code der anderen Person zu scannen.
Wenn Sie nebeneinander stehen, ist das Scannen des QR-Codes am schnellsten. Die andere Person öffnet ihren Tab Profil, wo ihr QR-Code steht, und Sie tippen auf Kontakt-QR scannen. Oder umgekehrt: Sie zeigen Ihr Profil und lassen sich scannen.
@shot /blog/simple-guide/profile.png | Der Tab Profil mit Avatar, Name, QR-Code, der Schaltfläche Profil teilen und einer Lightning-Adresse | Der Tab Profil. Den QR-Code scannt die andere Person; den Link verschicken Sie mit Profil teilen.
Wenn Sie nicht beisammen sind, tippen Sie in das Suchfeld einen Namen oder Spitznamen. Linky sucht unter den Leuten, die Linky oder einen anderen Client des Nostr-Netzwerks nutzen, auf dem Linky läuft. Oft findet es mehrere Leute mit demselben Namen. Als ich „Petr“ eingab, fand es sechs. Den richtigen Petr erkennen Sie am Avatar, und wenn nicht, fragen Sie ihn. Neben dem richtigen Namen tippen Sie auf Hinzufügen, und der Kontakt wird gespeichert. Bei jemandem, den Sie schon haben, steht stattdessen Öffnen.
@shot /blog/simple-guide/contact-new-search.png | Die Seite Kontakt hinzufügen mit Suchergebnissen für den Namen Hynek und Schaltflächen Hinzufügen | Suche nach Namen. Neben der gefundenen Person tippen Sie auf Hinzufügen.
Statt eines Namens nimmt dasselbe Feld auch:
- Einen **npub**, eine lange Zeichenkette, die mit npub1 beginnt. Das ist die öffentliche Kennung eines Kontos, so etwas wie eine Kontonummer, die Ihnen die andere Person schickt. Das Symbol rechts im Feld fügt sie aus der Zwischenablage ein.
- Einen **NIP-05**, einen verifizierten Namen in der Form name@domain.de, falls die andere Person einen eingerichtet hat.
- Einen **reservierten Namen**, also einen Namen, den jemand auf linky.fit registriert hat. Tippen Sie einfach zum Beispiel „alice“.
- Die **Lightning-Adresse** von jemandem, der Linky nicht hat. Linky bietet Lightning-Adresse speichern an, und Sie können ihm dann Geld schicken, auch wenn Sie nicht miteinander schreiben.
Wenn Linky nichts findet, bietet es die Schaltfläche Kontakt erstellen an, und Sie tragen die Daten von Hand ein.
Aus der Ferne ist ein Profil-Link am bequemsten. Jeder Linky-Nutzer hat eine Seite unter linky.fit/p/… und verschickt sie aus dem Tab Profil mit Profil teilen. Wer den Link öffnet, tippt auf In Linky öffnen und hat Sie in den Kontakten, mit einem schon vorgetippten Gruß.
@demo profile-open | Mia öffnet den Profil-Link, tippt auf In Linky öffnen und grüßt Dave.
### 3.1.2 Kontaktdaten, Gruppen und Löschen
Wenn Sie in einer Unterhaltung oben rechts auf den Stift tippen, öffnet sich die Seite Kontakt bearbeiten mit den Feldern Name, Kennung, Lightning-Adresse und Gruppe. Sobald Sie etwas ändern, erscheint unten die Schaltfläche Änderungen speichern.
@shot /blog/simple-guide/contact-edit.png | Die Seite Kontakt bearbeiten mit den Feldern Name, Kennung, Lightning-Adresse und Gruppe und einem Papierkorb-Symbol oben rechts | Kontakt bearbeiten. Der Papierkorb oben rechts löscht den Kontakt.
Den Namen ändern Sie, wie Sie wollen; Linky zeigt ihn nur Ihnen. Die Kennung lassen Sie besser in Ruhe; das ist der npub, an dem Linky den Kontakt erkennt. Bei Linky-Nutzern hat die Lightning-Adresse die Form npub…@linky.fit. Registriert der Kontakt einen eigenen Namen, etwa pepa@linky.fit, sehen Sie diese Adresse. In das Feld Gruppe tippen Sie zum Beispiel Familie und bestätigen mit Enter. Mit einem neuen Namen entsteht die Gruppe, und unter Kontakte können Sie dann nach Gruppen filtern. Ein Tipp auf eine vorhandene Gruppe fügt den Kontakt ihr hinzu.
Das Papierkorb-Symbol oben rechts löscht den Kontakt mit einem Tipp. Gleich danach erscheint unten Rückgängig, falls Sie sich vertan haben. Und wenn die gelöschte Person Ihnen wieder schreibt, kommt der Kontakt von selbst zurück, sodass Ihnen keine Nachricht entgeht.
### 3.2 Nachrichten
Um jemandem zu schreiben, tippen Sie auf seinen Kontakt. Die Unterhaltung öffnet sich, unten ist das Feld Nachricht. Daneben ist die Schaltfläche für Anhänge, mit der Sie ein Bild oder ein PDF hinzufügen. Achtung: Wählen Sie den Anhang, bevor Sie zu tippen beginnen. Sobald etwas im Feld steht, wird aus der Anhang-Schaltfläche Senden. Ein Bild darf bis zu 20 MB haben, ein PDF 2 MB.
Wenn Sie auf eine Nachricht tippen, bietet Linky eine Reihe Emojis für eine Reaktion (das Plus öffnet den ganzen Emoji-Katalog) und die Aktionen Antworten, Kopieren und Löschen. Bei eigenen Textnachrichten kommt Bearbeiten dazu. Das Löschen gilt für beide Seiten; anstelle der Nachricht bleibt bei Ihnen wie beim Gegenüber nur „Nachricht gelöscht“.
@shot /blog/simple-guide/message-actions.png | Das Menü der Nachrichtenaktionen mit Reaktionen und den Einträgen Antworten, Bearbeiten, Kopieren und Löschen | Tipp auf eine Nachricht: Reaktionen, Antworten, Bearbeiten, Kopieren und Löschen.
### 3.2.1 Zahlungen zwischen Ihnen und einem Kontakt
Unten in der Unterhaltung sind die Schaltflächen Anfordern und Bezahlen. Ob Linky Ihnen Euro oder eine andere Währung zeigt, verschickt werden immer Sats, Bruchteile eines Bitcoins. Den Betrag können Sie trotzdem in Euro eingeben, etwa 20 EUR, und Linky rechnet ihn um. Ein Tipp auf den Betrag wechselt zwischen den Währungen. Standardmäßig sind Ihre Landeswährung und Sats eingeschaltet; weitere Währungen fügen Sie in den Einstellungen unter Einheiten hinzu.
Mit Anfordern bitten Sie einen Kontakt, Ihnen zu zahlen. Auf der Seite Kontakt bezahlen tippen Sie den Betrag ein, fügen bei Bedarf eine Notiz hinzu und tippen auf Anfordern. In der Unterhaltung erscheint eine Zahlungsanforderung mit dem Betrag. Die andere Person bezahlt sie mit einem Tipp, oder sie lehnt ab, und Sie sehen bei der Anforderung Abgelehnt.
@shot /blog/simple-guide/contact-request.png | Die Seite Kontakt bezahlen mit einem Betrag, einem Ziffernblock und der Schaltfläche Anfordern | Eine Zahlungsanforderung. Den Betrag tippen Sie auf dem Ziffernblock ein und tippen auf Anfordern.
@demo chat-request | Eine Zahlungsanforderung in der Unterhaltung. Die andere Person bestätigt sie mit einem Tipp.
Mit Bezahlen schicken Sie einem Kontakt Geld. Auf derselben Seite Kontakt bezahlen sehen Sie den Namen des Empfängers, den verfügbaren Betrag und neben dem Namen ein kleines Symbol. Eine Bohne steht für Cashu, ein Blitz für Lightning; ein Tipp wechselt zwischen beiden. Was Cashu und Lightning sind, ist jetzt egal; lassen Sie Cashu, das ist einfacher. Betrag eintippen, auf Bezahlen tippen, fertig. Natürlich brauchen Sie genug Guthaben in Linky, sonst ist die Schaltfläche Bezahlen ausgegraut.
@demo chat-payment | Eine Zahlung an einen Kontakt kommt als Nachricht in der Unterhaltung an.
### 3.3 Wallet
Im Tab Wallet sehen Sie in der Mitte, wie viel Geld Sie haben. Ein Tipp auf den Betrag wechselt die Währung. Darunter sind die Schaltflächen Empfangen und Senden und der Link Transaktionen anzeigen. In der Wallet schicken Sie Geld in Linky, empfangen Zahlungen auch von Leuten, die Linky nicht haben (sie sollten das bald ändern), und bezahlen Waren oder Dienstleistungen.
@demo wallet | Der Tab Wallet: Guthaben, Empfangen, Senden und Transaktionen.
### 3.3.1 Geld empfangen
Tippen Sie auf Empfangen, und die Seite Konto aufladen erscheint. Tippen Sie den Betrag ein, den Sie bekommen wollen, mit einem Tipp auf den Betrag wechseln Sie die Währung, und tippen Sie auf Aufladerechnung anzeigen. Eine Rechnung ist einfach eine Zahlungsaufforderung über einen Betrag; so heißt das bei Bitcoin.
@shot /blog/simple-guide/topup.png | Die Seite Konto aufladen mit einem Betrag, einem Ziffernblock und den Schaltflächen Aufladerechnung anzeigen, Beliebiger Betrag und Einfügen | Konto aufladen. Betrag eintippen und die Rechnung anzeigen lassen.
Die Seite Aufladerechnung zeigt den Betrag, die Zeile Mint: cashu.cz (um den Mint kümmern Sie sich jetzt nicht; das ist der Dienst, der Ihre Sats in Linky verwahrt) und einen QR-Code mit den Zahlungsdaten. Ist der Zahler bei Ihnen, zeigen Sie ihn ihm; er scannt ihn in seine Wallet und bestätigt die Zahlung. Das Geld kommt praktisch sofort in Ihrem Linky an. Ist der Zahler nicht bei Ihnen, benutzen Sie die Schaltfläche Kopieren unter dem QR-Code. Die Rechnung als Text fügen Sie dann in jede App ein, die Sie beide benutzen, etwa Signal oder E-Mail.
@shot /blog/simple-guide/topup-invoice.png | Die Seite Aufladerechnung mit Betrag, dem Mint cashu.cz, einem QR-Code und der Schaltfläche Kopieren | Die Aufladerechnung. Den QR-Code zeigen Sie dem Zahler, oder Sie kopieren die Rechnung und verschicken sie.
Was genau im QR-Code steckt, bestimmt die Empfangsmethode in den Einstellungen im Abschnitt Zahlungen. Zur Wahl stehen:
- **Lightning**: eine gewöhnliche Lightning-Rechnung. Jede Bitcoin-Wallet mit Lightning bezahlt sie.
- **Cashu**: eine Anforderung für Wallets, die Cashu können. Die Zahlung kommt direkt als Cashu an, ohne Lightning-Gebühren.
- **Universell**: beides in einem QR-Code. Die Wallet des Zahlers nimmt, was sie kann. Deshalb ist das voreingestellt; lassen Sie es so.
Wenn Sie Linky selbst aufladen wollen, ist der Ablauf derselbe. Sie erstellen eine Rechnung und bezahlen sie aus einer anderen Wallet. Ist die auf einem anderen Telefon, zeigen Sie ihr den QR-Code. Ist sie auf demselben Telefon oder am Computer, kopieren Sie die Rechnung und fügen sie in die andere Wallet ein.
Die Schaltfläche Beliebiger Betrag zeigt den QR-Code Ihrer Lightning-Adresse. Darauf kann Ihnen jeder einen beliebigen Betrag nach eigenem Ermessen schicken, auch wiederholt, und Sie müssen nicht jedes Mal eine Rechnung erstellen. Die Schaltfläche Einfügen fügt aus der Zwischenablage entweder einen Betrag ein oder gleich eine Rechnung oder einen Cashu-Token, den Ihnen jemand geschickt hat.
@shot /blog/simple-guide/topup-no-amount.png | Die Seite Beliebigen Betrag empfangen mit einem QR-Code und einer Lightning-Adresse | Beliebiger Betrag: der QR-Code Ihrer Lightning-Adresse, auf die Ihnen jeder schicken kann, so viel er will.
### 3.3.2 Geld senden
Tippen Sie auf Senden. Es öffnet sich ein QR-Scanner, darunter Empfänger eingeben und die Schaltflächen Einfügen, Ausstellen und Galerie. Meistens richten Sie das Telefon einfach auf den QR-Code eines Händlers oder Freundes, Linky liest ihn, zeigt den Betrag, und Sie bestätigen.
@shot /blog/simple-guide/send-scan.png | Die Seite Senden mit einem QR-Scanner, dem Eintrag Empfänger eingeben und den Schaltflächen Einfügen, Ausstellen und Galerie | Senden. Der Scanner liest einen QR-Code; die Schaltflächen darunter decken die übrigen Fälle ab.
- **Empfänger eingeben** benutzen Sie, wenn Ihnen jemand eine Rechnung als Text geschickt hat. In das Feld fügen Sie eine Lightning-Adresse, eine Rechnung, eine LNURL oder eine Cashu-Anforderung ein. Wenn Sie einen Namen tippen, schlägt Linky passende Kontakte vor.
- **Einfügen** macht dasselbe direkt mit der Zwischenablage. Rechnung oder Adresse aus der Nachricht kopieren, auf Einfügen tippen, fertig.
- **Galerie** liest einen QR-Code aus einem gespeicherten Bild, etwa einem Screenshot.
- **Ausstellen** erzeugt einen Cashu-Token, also Sats als Text oder QR-Code. Das ist praktisch für jemanden, der noch keine Wallet hat. Schicken Sie ihm den Token mit einer beliebigen App, und Linky hilft ihm, ihn einzulösen.
@shot /blog/simple-guide/manual-pay.png | Die Seite Senden mit dem Feld Empfänger für eine Lightning-Adresse, eine Rechnung, eine LNURL oder eine Cashu-Anforderung | Empfänger eingeben. Das Feld nimmt eine Lightning-Adresse, eine Rechnung, eine LNURL oder eine Cashu-Anforderung.
@demo token-share | Einen ausgestellten Token verschicken Sie mit jeder App, auch an jemanden ohne Linky.
## Wie es weitergeht
Das reicht, um die ersten Kontakte hinzuzufügen, ein wenig aufzuladen und mit dem Bezahlen anzufangen. Den Rest, Proxy-Zahlungen, regelmäßige Zahlungen oder einen eigenen Linky-Namen, entdecken Sie, wenn Sie ihn brauchen; die Anleitung in den Einstellungen führt Sie hin. Und wenn etwas nicht funktioniert, schreiben Sie den Autoren direkt in Linky: In den Einstellungen gibt es den Eintrag Feedback.`,
    },
  },
};
