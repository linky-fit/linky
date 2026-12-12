import type { Article } from "../../article";
import { hynek } from "../../authors";

export const article: Article = {
  publishedOn: "2026-10-28",
  author: hynek,
  cover: "/blog/finding-contacts/cover.jpg",
  translations: {
    en: {
      title: "How to find your contacts in Linky",
      description:
        "Linky knows no phone numbers or e-mails, so you start with an empty contact list. Six ways to fill it with people you know: a QR code, new users, search by name, people nearby, sharing contacts in a message and an NFC card.",
      coverAlt:
        "Three phones with the Linky app: contacts nearby, adding a contact and contacts shared in a chat",
      body: `
Install WhatsApp or Signal and within seconds you have dozens of contacts, matched by phone number. Linky deliberately cannot do that. We do not want your phone number, your e-mail or any ID. A Linky account comes from keys your phone generates on its own.
That has one rather unpleasant downside. After installing, your Contacts tab is empty and the app has no idea who you actually know. So in Linky we put a lot of work into making it as easy as possible to find the person standing next to you or the one you already chat with elsewhere. Here is an overview of every way that works in Linky today.
## 1. QR code
The classic, and it works on every phone and on the web. Every Linky user has their QR code in the Profile tab. The other person taps the button with the person and the plus in Contacts, then {{Scan contact QR}}, and points the camera at it. Or the other way round: you scan theirs.
When you are not in the same place, send a link instead of the QR code. The {{Share profile}} button creates a linky.fit/p/… address you can send in any messenger. Whoever opens it sees your name and avatar and adds you with the {{Open in Linky}} button.
@row
@shot /blog/simple-guide/profile.png | The Profile tab with an avatar, a name, a QR code and the Share profile button | The QR code in the Profile tab. Just show it, the other side scans it.
@demo profile-open | Mia gets a profile link, taps Open in Linky and has Dave in her contacts.
@end
## 2. New users
@aside-right /blog/simple-guide/contact-new.png | The Add contact page with the Scan contact QR button, the search field and two new users under Suggestions | Suggestions at the bottom of Add contact: Linky users who joined in the last hour.
The situation we see most often: a friend next to you has just installed Linky and you want to send them their first sats. That is why the bottom of the {{Add contact}} page shows, under suggestions, the accounts created in the last hour with a {{New}} badge. Usually that friend is among them. Tap them and you are done.
Keep in mind that everyone picks their own name and avatar. Before you send a new contact anything, make sure they really are who you think. Only add people you know in person.
@end
## 3. Search by registered name
On the {{Add contact}} page there is a search field under the QR button. The most reliable search is by the Linky name a person has registered. When Alice reserved the address alice@linky.fit in her profile, typing “alice” is enough and Linky finds her. You register a name in the Profile tab through the pencil and {{Reserve address}}, paid in sats from your wallet. A verified name from another app on the Nostr network, in the form name@domain.com, works the same way.
The same field also takes:
- **A name or nickname.** Linky searches the profiles on the Nostr network it runs on. It often finds several people with the same name; you tell the right one by the avatar, and if not, ask.
- **An npub**, the long string starting with npub1. It is the public identifier of an account, something the other person can send you. The icon on the right pastes it from the clipboard.
- **The Lightning address** of someone without Linky. You will not chat, but you can send them money.
@shot /blog/simple-guide/contact-new-search.png | The Add contact page with search results for the name hynek; the first result has the address hynek@linky.fit | Searching by name. The registered Linky name comes first in the list.
## 4. People nearby
The {{Beacon}} is for rooms with several Linky users in them, a meetup for instance. Over Bluetooth your phone announces that you are around and listens for the others. While Linky is open, anyone scanning nearby sees your npub and can add you. On the {{Add contact}} page such people show up under suggestions with a {{Nearby}} badge.
Contacts who have saved you, and whom you have saved, also see when you are close by. You can attach an intent to the beacon, {{Buys BTC}} or {{Sells BTC}}. Whoever wants to buy sats for cash at the meetup sees at once which of their contacts is selling.
You turn the beacon on in the {{Proxy payments}} tab, in the {{Nearby}} section. It is available in the Android app. It needs Bluetooth and shows a notification while it runs, so you know you are broadcasting.
@row
@shot /blog/finding-contacts/contacts-nearby.png | The Contacts tab with a Nearby section showing the avatars You, Mia with a Sells BTC badge, Dave and Ben | Nearby contacts at the top of the Contacts tab. Mia let everyone know she sells bitcoin.
@shot /blog/finding-contacts/beacon.png | The Proxy payments tab with the beacon on, broadcasting to three contacts, and Sells BTC selected | The beacon in the Proxy payments tab: the switch, the broadcast status and what you want to trade.
@end
## 5. Sharing contacts and groups in a message
@aside-left /blog/finding-contacts/chat-contacts.png | A chat with Mia, who sent the Climbers group with three contacts and an Add all button | Mia sent the whole Climbers group. The Add all button saves three contacts at once.
Once you have a few contacts, the most natural path to more leads through them. In a chat, type {{@}} and start writing a name. Linky offers your contacts, and the inserted contact shows up in the sent message as a pill with an avatar. The recipient taps it and saves it.
The same works for whole groups. If your contacts are sorted into groups, say Climbers or Family, typing {{@Climbers}} inserts all of them at once. The other side gets an {{Add all}} button under the message and can then put the new contacts into a group of their own. One person can save the rest of the crowd from scanning six QR codes.
@end
## 6. NFC card
Another way to hand someone your contact is to touch a card to their phone. In the Android app, the Profile tab has a {{Write to tag}} button. It writes your public identifier, the npub, to any NFC tag or card. Whoever then touches the card to a phone with Linky gets your profile opened and saves you with one tap. Nothing to scan, nothing to type.
@row
@shot /blog/finding-contacts/profile-nfc.png | The Profile tab with a QR code and the Share profile and Write to tag buttons | The Write to tag button in the Profile tab writes your npub to an NFC card.
@shot /blog/finding-contacts/nfc-modal.png | The Ready to Scan dialog asking to approach an NFC tag | After the tap, just hold the tag to the back of the phone.
@end
Blank NFC tags cost next to nothing and a Linky card fits in your wallet next to the bank card. At a meetup you pass it across the table, in a shop you touch it to the terminal. The same way you can load sats onto a tag, but that is another article.
## You do not need hundreds of contacts
An empty list looks like a drawback at first, but it has another side. In Linky you do not carry hundreds of people you swapped numbers with ten years ago. You only have the ones you added yourself and really know. For a wallet that is exactly what you want. You pay people you trust, and they pay you.
A few contacts are enough. The friend you split lunch with, someone from the family and one or two people who sell you sats for cash. The network then grows on its own: every new contact can send you their contacts and groups in a message. And do not be afraid to delete contacts you added on a whim and no longer remember who they are. If such a person writes to you again, the contact comes back by itself, history included.
And if you do not know anyone with Linky yet, go to the nearest bitcoin meetup or conference. That is where NFC cards, QR codes and beacons are thickest, and you will bring your first contacts home in one evening. Linky is, in the end, mostly about people; bitcoin is just the way to send value between them.`,
    },
    cs: {
      title: "Jak v Linky najít své kontakty",
      description:
        "Linky nezná telefonní čísla ani e-maily, takže začínáte s prázdným seznamem kontaktů. Tady je šest způsobů, jak do něj dostat lidi, které znáte: QR kód, noví uživatelé, hledání podle jména, lidé v okolí, sdílení kontaktů ve zprávě a NFC karta.",
      coverAlt:
        "Tři telefony s aplikací Linky: kontakty v okolí, přidání kontaktu a sdílené kontakty v chatu",
      body: `
Když si nainstalujete WhatsApp nebo Signal, máte během pár vteřin desítky kontaktů na základě vašich telefonních čísel. Linky tohle záměrně neumí. Nechceme znát vaše telefonní číslo, e-mail ani žádný doklad. Účet na Linky vzniká z klíčů, které si telefon vygeneruje sám.
Má to jednu dost nepříjemnou nevýhodu. Po instalaci máte v Kontaktech prázdno a aplikace neví, koho ve skutečnosti znáte. Proto se v Linky hodně soustředíme na to, aby bylo co nejjednodušší najít člověka, který stojí vedle vás nebo se kterým si píšete jinde. Tady je přehled všech způsobů, které dnes v Linky fungují.
## 1. QR kód
Klasika, která funguje na každém telefonu i na webu. Každý uživatel Linky má v záložce Profil svůj QR kód. Druhý člověk v Kontaktech klepne na tlačítko s panáčkem a plusem, pak na {{Načíst QR kontaktu}} a namíří kameru. Nebo naopak: vy naskenujete jeho.
Když u sebe nejste, pošlete místo QR kódu odkaz. Tlačítko {{Sdílet profil}} vytvoří adresu linky.fit/p/…, kterou pošlete v jakémkoli messengeru. Kdo ji otevře, uvidí vaše jméno a avatar a tlačítkem {{Otevřít v Linky}} si vás přidá.
@row
@shot /blog/simple-guide/profile.png | Záložka Profil s avatarem, jménem, QR kódem a tlačítkem Sdílet profil | QR kód v záložce Profil. Stačí ho ukázat, druhá strana ho naskenuje.
@demo profile-open | Mia dostane odkaz na profil, klepne na Otevřít v Linky a má Davea v kontaktech.
@end
## 2. Noví uživatelé
@aside-right /blog/simple-guide/contact-new.png | Stránka Přidat kontakt s tlačítkem Načíst QR kontaktu, vyhledávacím polem a dvěma novými uživateli v Návrzích | Návrhy dole na stránce Přidat kontakt: noví uživatelé Linky z poslední hodiny.
Nejčastější situace, se kterou se potkáváme: kamarád si vedle vás právě nainstaloval Linky a vy mu chcete poslat první saty. Proto dole na stránce {{Přidat kontakt}} ukazujeme v návrzích účty, které vznikly v poslední hodině, se štítkem {{Nový}}. Zpravidla je mezi nimi právě ten kamarád. Klepnete na něj a je to.
Pozor na to, že jméno a avatar si každý vybírá sám. Než novému kontaktu něco pošlete, ujistěte se, že je to opravdu ten, za koho ho máte. Přidávejte si jen lidi, které osobně znáte.
@end
## 3. Vyhledání podle registrovaného jména
Na stránce {{Přidat kontakt}} je pod tlačítkem pro QR kód vyhledávací pole. Nejspolehlivější je hledat podle Linky jména, které si člověk zaregistroval. Když si Alice v profilu rezervovala adresu alice@linky.fit, stačí napsat „alice“ a Linky ji najde. Jméno se registruje v záložce Profil přes tužku a {{Rezervovat adresu}} a platí se saty z peněženky. Stejně funguje i ověřené jméno z jiné aplikace na síti Nostr ve tvaru jmeno@domena.cz.
Do stejného pole můžete vložit i:
- **Jméno nebo přezdívku.** Linky prohledá profily na síti Nostr, na které běží. Často najde víc lidí stejného jména, toho správného poznáte podle avataru, a když ne, zeptejte se.
- **npub**, dlouhý řetězec začínající na npub1. Je to veřejný identifikátor účtu, který vám druhý může poslat. Ikona vpravo ho vloží ze schránky.
- **Lightning adresu** někoho, kdo Linky nemá. Psát si nebudete, ale peníze mu posílat můžete.
@shot /blog/simple-guide/contact-new-search.png | Stránka Přidat kontakt s výsledky hledání jména hynek, první výsledek má adresu hynek@linky.fit | Hledání podle jména. Registrované Linky jméno je v seznamu první.
## 4. Lidé v okolí
{{Maják}} je funkce pro situace, kdy je v místnosti víc lidí s Linky, třeba na meetupu. Telefon přes Bluetooth vysílá, že jste poblíž, a zároveň poslouchá ostatní. Dokud máte Linky otevřené, uvidí váš npub každý, kdo v okolí hledá, a může si vás přidat. Na stránce {{Přidat kontakt}} se takoví lidé objeví v návrzích se štítkem {{V okolí}}.
Kontakty, které si vás už uložily a vy je, vidí navíc, když jste poblíž. K majáku můžete připojit i záměr {{Koupí BTC}} nebo {{Prodá BTC}}. Kdo chce na meetupu koupit saty za hotovost, hned vidí, kdo z jeho známých prodává.
Maják zapnete v záložce {{Proxy platby}} v sekci {{V okolí}}. Je dostupný v aplikaci pro Android. Potřebuje Bluetooth a dokud běží, ukazuje notifikaci, abyste věděli, že vysíláte.
@row
@shot /blog/finding-contacts/contacts-nearby.png | Záložka Kontakty se sekcí V okolí, ve které jsou avatary Vy, Mia se štítkem Prodá BTC, Dave a Ben | Kontakty v okolí nahoře v záložce Kontakty. Mia dala vědět, že prodává bitcoin.
@shot /blog/finding-contacts/beacon.png | Záložka Proxy platby se zapnutým majákem, který vysílá třem kontaktům, a volbou Prodá BTC | Maják v záložce Proxy platby: přepínač, stav vysílání a volba, co chcete obchodovat.
@end
## 5. Sdílení kontaktů a skupin ve zprávě
@aside-left /blog/finding-contacts/chat-contacts.png | Konverzace s Miou, která poslala skupinu Lezci se třemi kontakty a tlačítkem Přidat všechny | Mia poslala celou skupinu Lezci. Tlačítko Přidat všechny uloží tři kontakty najednou.
Jakmile pár kontaktů máte, nejpřirozenější cesta k dalším vede přes ně. V konverzaci napište {{@}} a začněte psát jméno. Linky nabídne vaše kontakty a vložený kontakt se v odeslané zprávě ukáže jako štítek s avatarem. Příjemce na něj klepne a uloží si ho.
Totéž funguje pro celé skupiny. Když máte kontakty roztříděné do skupin, třeba Lezci nebo Rodina, napíšete {{@Lezci}} a do zprávy se vloží všichni najednou. Druhá strana má u zprávy tlačítko {{Přidat všechny}} a hned potom si může všechny nové kontakty zařadit do vlastní skupiny. Jeden člověk tak může zbytku party ušetřit skenování šesti QR kódů.
@end
## 6. NFC karta
Alternativní způsob, jak někomu předat svůj kontakt, je přiložit kartu k jeho telefonu. V záložce Profil je v aplikaci pro Android tlačítko {{Nahrát na tag}}. Na libovolný NFC tag nebo kartu zapíše váš veřejný identifikátor, takzvaný npub. Kdo pak kartu přiloží k telefonu s Linky, otevře se mu váš profil a jedním klepnutím si vás uloží. Nic nemusí skenovat ani psát.
@row
@shot /blog/finding-contacts/profile-nfc.png | Záložka Profil s QR kódem a tlačítky Sdílet profil a Nahrát na tag | Tlačítko Nahrát na tag v záložce Profil zapíše váš npub na NFC kartu.
@shot /blog/finding-contacts/nfc-modal.png | Dialog Připraveno ke skenování s výzvou Přiložte NFC tag | Po klepnutí stačí přiložit tag k zadní straně telefonu.
@end
Prázdné NFC tagy stojí pár korun a karta s Linky se vejde do peněženky vedle platební. Na meetupu ji podáte přes stůl, v obchodě ji přiložíte k pokladně. Stejným způsobem jde na tag nahrát i saty, ale to je na jiný článek.
## Nepotřebujete stovky kontaktů
Prázdný seznam na začátku vypadá jako nevýhoda, ale má i druhou stranu. V Linky nemáte stovky lidí, se kterými jste si před deseti lety vyměnili číslo. Máte v něm jen ty, které jste si přidali sami a které opravdu znáte. Pro peněženku je to vlastně přesně to, co chcete. Platíte lidem, kterým věříte, a oni vám.
Stačí pár kontaktů. Kamarád, se kterým si posíláte peníze za oběd, někdo z rodiny a jeden dva lidi, kteří vám prodají saty za hotovost. Síť pak roste sama: každý nový kontakt vám může ve zprávě poslat své kontakty a skupiny. A nebojte se mazat kontakty, které jste si přidali nahodile a u kterých si už nepamatujete, o koho přesně jde. Když vám takový člověk znovu napíše, kontakt se i s historií vrátí sám.
A pokud zatím nikoho s Linky neznáte, zajděte na nejbližší bitcoinový meetup nebo konferenci. Tam je NFC karet, QR kódů a zapnutých majáků nejvíc a první kontakty si odnesete během jednoho večera. Linky je nakonec hlavně o lidech, bitcoin je jen způsob, jak si mezi nimi posílat hodnotu.`,
    },
    de: {
      title: "So finden Sie Ihre Kontakte in Linky",
      description:
        "Linky kennt weder Telefonnummern noch E-Mails, Sie starten also mit einer leeren Kontaktliste. Sechs Wege, sie mit Menschen zu füllen, die Sie kennen: QR-Code, neue Nutzer, Suche nach Namen, Menschen in der Nähe, Kontakte in einer Nachricht teilen und eine NFC-Karte.",
      coverAlt:
        "Drei Telefone mit der Linky-App: Kontakte in der Nähe, Kontakt hinzufügen und im Chat geteilte Kontakte",
      body: `
Wer WhatsApp oder Signal installiert, hat in Sekunden Dutzende Kontakte, abgeglichen über die Telefonnummer. Linky kann das mit Absicht nicht. Wir wollen weder Telefonnummer noch E-Mail noch einen Ausweis. Ein Linky-Konto entsteht aus Schlüsseln, die das Telefon selbst erzeugt.
Das hat einen ziemlich unangenehmen Nachteil. Nach der Installation ist der Tab Kontakte leer, und die App weiß nicht, wen Sie tatsächlich kennen. Deshalb legen wir in Linky viel Wert darauf, dass Sie die Person neben sich, oder die, mit der Sie schon woanders schreiben, so einfach wie möglich finden. Hier ist ein Überblick über alle Wege, die heute in Linky funktionieren.
## 1. QR-Code
Der Klassiker, und er funktioniert auf jedem Telefon und im Web. Jeder Linky-Nutzer hat seinen QR-Code im Tab Profil. Die andere Person tippt in Kontakte auf den Button mit der Figur und dem Plus, dann auf {{Kontakt-QR scannen}}, und hält die Kamera darauf. Oder umgekehrt: Sie scannen ihren.
Wenn Sie nicht am selben Ort sind, schicken Sie statt des QR-Codes einen Link. Der Button {{Profil teilen}} erzeugt eine Adresse linky.fit/p/…, die Sie in jedem Messenger verschicken können. Wer sie öffnet, sieht Ihren Namen und Avatar und fügt Sie mit dem Button {{Open in Linky}} hinzu.
@row
@shot /blog/simple-guide/profile.png | Der Tab Profil mit Avatar, Name, QR-Code und dem Button Profil teilen | Der QR-Code im Tab Profil. Einfach zeigen, die andere Seite scannt ihn.
@demo profile-open | Mia bekommt einen Profil-Link, tippt auf Open in Linky und hat Dave in ihren Kontakten.
@end
## 2. Neue Nutzer
@aside-right /blog/simple-guide/contact-new.png | Die Seite Kontakt hinzufügen mit dem Button Kontakt-QR scannen, dem Suchfeld und zwei neuen Nutzern unter Vorschläge | Vorschläge unten auf Kontakt hinzufügen: Linky-Nutzer aus der letzten Stunde.
Die Situation, die wir am häufigsten erleben: Ein Freund neben Ihnen hat gerade Linky installiert und Sie wollen ihm die ersten Sats schicken. Deshalb zeigt die Seite {{Kontakt hinzufügen}} unten in den Vorschlägen die Konten der letzten Stunde mit dem Abzeichen {{Neu}}. Meist ist genau dieser Freund darunter. Antippen, fertig.
Bedenken Sie, dass jeder seinen Namen und Avatar selbst wählt. Bevor Sie einem neuen Kontakt etwas schicken, vergewissern Sie sich, dass es wirklich die Person ist, für die Sie sie halten. Fügen Sie nur Menschen hinzu, die Sie persönlich kennen.
@end
## 3. Suche nach dem registrierten Namen
Auf der Seite {{Kontakt hinzufügen}} liegt unter dem QR-Button ein Suchfeld. Am zuverlässigsten ist die Suche nach dem Linky-Namen, den jemand registriert hat. Hat Alice in ihrem Profil die Adresse alice@linky.fit reserviert, reicht „alice“ und Linky findet sie. Den Namen registrieren Sie im Tab Profil über den Stift und {{Adresse reservieren}}, bezahlt in Sats aus der Wallet. Genauso funktioniert ein verifizierter Name aus einer anderen App im Nostr-Netzwerk, in der Form name@domain.de.
In dasselbe Feld können Sie auch eingeben:
- **Einen Namen oder Spitznamen.** Linky durchsucht die Profile im Nostr-Netzwerk, auf dem es läuft. Oft findet es mehrere Personen mit demselben Namen; die richtige erkennen Sie am Avatar, und wenn nicht, fragen Sie nach.
- **Einen npub**, die lange Zeichenkette, die mit npub1 beginnt. Das ist die öffentliche Kennung eines Kontos, die Ihnen die andere Person schicken kann. Das Symbol rechts fügt sie aus der Zwischenablage ein.
- **Die Lightning-Adresse** von jemandem ohne Linky. Schreiben werden Sie nicht, aber Geld schicken können Sie.
@shot /blog/simple-guide/contact-new-search.png | Die Seite Kontakt hinzufügen mit Suchergebnissen für den Namen hynek; das erste Ergebnis hat die Adresse hynek@linky.fit | Suche nach Namen. Der registrierte Linky-Name steht in der Liste ganz oben.
## 4. Menschen in der Nähe
Der {{Beacon}} ist für Räume mit mehreren Linky-Nutzern gedacht, etwa ein Meetup. Über Bluetooth meldet Ihr Telefon, dass Sie in der Nähe sind, und hört auf die anderen. Solange Linky geöffnet ist, sieht jeder, der die Umgebung scannt, Ihren npub und kann Sie hinzufügen. Auf der Seite {{Kontakt hinzufügen}} erscheinen solche Personen in den Vorschlägen mit dem Abzeichen {{In der Nähe}}.
Kontakte, die Sie gespeichert haben und die Sie gespeichert haben, sehen außerdem, wenn Sie in der Nähe sind. Dem Beacon können Sie eine Absicht mitgeben, {{Kauft BTC}} oder {{Verkauft BTC}}. Wer auf dem Meetup Sats gegen Bargeld kaufen will, sieht sofort, wer von seinen Bekannten verkauft.
Den Beacon schalten Sie im Tab {{Proxy-Zahlungen}} im Abschnitt {{In der Nähe}} ein. Er ist in der Android-App verfügbar. Er braucht Bluetooth und zeigt, solange er läuft, eine Benachrichtigung, damit Sie wissen, dass Sie senden.
@row
@shot /blog/finding-contacts/contacts-nearby.png | Der Tab Kontakte mit dem Abschnitt In der Nähe und den Avataren Du, Mia mit dem Abzeichen Verkauft BTC, Dave und Ben | Kontakte in der Nähe oben im Tab Kontakte. Mia hat mitgeteilt, dass sie Bitcoin verkauft.
@shot /blog/finding-contacts/beacon.png | Der Tab Proxy-Zahlungen mit eingeschaltetem Beacon, der an drei Kontakte sendet, und der Auswahl Verkauft BTC | Der Beacon im Tab Proxy-Zahlungen: Schalter, Sendestatus und was Sie handeln möchten.
@end
## 5. Kontakte und Gruppen in einer Nachricht teilen
@aside-left /blog/finding-contacts/chat-contacts.png | Ein Chat mit Mia, die die Gruppe Kletterer mit drei Kontakten und dem Button Alle hinzufügen geschickt hat | Mia hat die ganze Gruppe Kletterer geschickt. Der Button Alle hinzufügen speichert drei Kontakte auf einmal.
Sobald Sie ein paar Kontakte haben, führt der natürlichste Weg zu weiteren über sie. Tippen Sie im Chat {{@}} und beginnen Sie, einen Namen zu schreiben. Linky schlägt Ihre Kontakte vor, und der eingefügte Kontakt erscheint in der gesendeten Nachricht als Pille mit Avatar. Der Empfänger tippt darauf und speichert ihn.
Dasselbe gilt für ganze Gruppen. Wenn Ihre Kontakte in Gruppen sortiert sind, etwa Kletterer oder Familie, fügt {{@Kletterer}} alle auf einmal ein. Die andere Seite bekommt unter der Nachricht den Button {{Alle hinzufügen}} und kann die neuen Kontakte danach gleich in eine eigene Gruppe einordnen. Eine Person erspart so dem Rest der Runde das Scannen von sechs QR-Codes.
@end
## 6. NFC-Karte
Ein anderer Weg, jemandem den eigenen Kontakt zu geben, ist eine Karte an sein Telefon zu halten. In der Android-App hat der Tab Profil den Button {{Auf Tag schreiben}}. Er schreibt Ihre öffentliche Kennung, den npub, auf einen beliebigen NFC-Tag oder eine Karte. Wer die Karte dann an ein Telefon mit Linky hält, bekommt Ihr Profil geöffnet und speichert Sie mit einem Tipp. Nichts scannen, nichts tippen.
@row
@shot /blog/finding-contacts/profile-nfc.png | Der Tab Profil mit QR-Code und den Buttons Profil teilen und Auf Tag schreiben | Der Button Auf Tag schreiben im Tab Profil schreibt Ihren npub auf eine NFC-Karte.
@shot /blog/finding-contacts/nfc-modal.png | Der Dialog Bereit zum Scannen mit der Aufforderung, einen NFC-Tag anzuhalten | Nach dem Tipp einfach den Tag an die Rückseite des Telefons halten.
@end
Leere NFC-Tags kosten fast nichts, und eine Linky-Karte passt neben die Bankkarte in die Geldbörse. Auf dem Meetup reichen Sie sie über den Tisch, im Laden halten Sie sie an die Kasse. Genauso lassen sich Sats auf einen Tag laden, aber das ist ein anderer Artikel.
## Sie brauchen keine Hunderte von Kontakten
Die leere Liste am Anfang wirkt wie ein Nachteil, hat aber auch eine andere Seite. In Linky schleppen Sie keine Hunderte von Leuten mit, mit denen Sie vor zehn Jahren Nummern getauscht haben. Sie haben nur die, die Sie selbst hinzugefügt haben und wirklich kennen. Für eine Wallet ist das genau das Richtige. Sie bezahlen Menschen, denen Sie vertrauen, und sie bezahlen Sie.
Ein paar Kontakte reichen. Der Freund, mit dem Sie das Mittagessen teilen, jemand aus der Familie und ein, zwei Leute, die Ihnen Sats gegen Bargeld verkaufen. Das Netz wächst dann von selbst: Jeder neue Kontakt kann Ihnen seine Kontakte und Gruppen in einer Nachricht schicken. Und haben Sie keine Scheu, Kontakte zu löschen, die Sie zufällig hinzugefügt haben und bei denen Sie nicht mehr wissen, wer das genau ist. Schreibt Ihnen so jemand wieder, kommt der Kontakt samt Verlauf von allein zurück.
Und wenn Sie noch niemanden mit Linky kennen, gehen Sie zum nächsten Bitcoin-Meetup oder zu einer Konferenz. Dort gibt es die meisten NFC-Karten, QR-Codes und eingeschalteten Beacons, und die ersten Kontakte nehmen Sie an einem Abend mit. Linky dreht sich am Ende vor allem um Menschen; Bitcoin ist nur der Weg, Wert zwischen ihnen zu bewegen.`,
    },
  },
};
