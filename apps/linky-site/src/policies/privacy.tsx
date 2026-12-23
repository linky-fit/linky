import { renderSitePage } from "../renderSitePage";
import { PolicyPage } from "./PolicyPage";

const copy = {
  en: {
    title: "Privacy Policy",
    sections: [
      {
        title: "On your device",
        paragraphs: [
          "Linky stores keys, contacts, messages and wallet history on your device. Local diagnostics can contain readable messages. Your browser may offer to save your recovery seed in its password manager. The site remembers your preferences. Its login demo uses a five-minute cookie and verifies your public key.",
        ],
      },
      {
        title: "Messages and sync",
        paragraphs: [
          "Nostr relays store and forward messages encrypted for participants. Linky’s servers do not keep a readable chat history. Recipients can save copies. Evolu relays sync encrypted data between devices. Recommended relays include Linky’s nostr.linky.fit and evolu.linky.fit as well as independent services. You can add others. Servers can see IP addresses, timing and identifiers such as the recipient’s public key on Nostr.",
          "Primal’s Blossom service hosts encrypted attachments, encrypted listing photos and public profile photos. Uploads can pass through Linky. When a message appears, a preview can automatically send its full link to Linky, which fetches the page and can cache the result. Even a private link can reveal sensitive details.",
        ],
      },
      {
        title: "What others see",
        paragraphs: [
          "Your public key, profile, Lightning address and relay lists can be public on Nostr. Linky displays public profiles on the web. For default avatars, DiceBear receives a public key or a random identifier. Listings can reach contacts of contacts. Trusted mints are shared with contacts by default. You can change sharing in Settings and Mints.",
          "Reports are signed, encrypted warnings visible to current and future direct contacts except the person concerned. They identify you and the person or listing. They include no messages or files. Reporting does not notify Linky’s team. Feedback goes to the team.",
        ],
      },
      {
        title: "Payments",
        paragraphs: [
          "Independent Cashu mints issue and redeem ecash. Mints and Lightning services process amounts and invoices. Linky can forward Lightning requests. Its @linky.fit address service records public keys, names, mint choices and payment quotes. Its service for older app versions can hold spendable ecash until claimed. The app also checks npub.cash for payments.",
          "Bank payment offers share transfer details with selected peers. An on-chain operator sees addresses and amounts and handles funds. Bitcoin transactions are public.",
        ],
      },
      {
        title: "Optional features",
        paragraphs: [
          "Linky stores public keys with push subscriptions or device tokens and reminder times. Browser providers, Expo, Apple or Google deliver notifications. Native push data can include your public key. Relays can see which keys receive notifications. Your device may show decrypted previews. Turn off notifications in Linky to unsubscribe. Registrations are removed on successful unsubscribe or when providers report them invalid.",
          "The camera scans QR codes and takes photos. Sharing suggestions give your system contact details. Bluetooth can reveal your presence to nearby contacts. Calls use the microphone and can route through Linky. Manage permissions on your device.",
        ],
      },
      {
        title: "How to delete your data",
        paragraphs: [
          "Back up your keys and secure your funds first. Settings → Log out clears local data. Unsynced changes can be lost. This does not erase relay history, hosted payment records or recipients’ copies. Restoring can bring synced data back. Providers may operate outside the EEA and apply their own retention rules.",
          "Contact us below about data held by Linky, including support correspondence and hosting logs. You can request access, correction, erasure, restriction or portability, object to processing or withdraw consent where applicable. You can complain to your data protection authority, including the Czech ÚOOÚ. Never send keys or tokens.",
        ],
        id: "how-to-delete-your-data",
      },
    ],
  },
  cs: {
    title: "Ochrana soukromí",
    sections: [
      {
        title: "Na tvém zařízení",
        paragraphs: [
          "Linky ukládá klíče, kontakty, zprávy a historii peněženky na tvém zařízení. Místní diagnostika může obsahovat čitelný text zpráv. Prohlížeč může nabídnout uložení obnovovacího seedu do správce hesel. Web si pamatuje tvá nastavení. Ukázka přihlášení používá pětiminutovou cookie a ověřuje tvůj veřejný klíč.",
        ],
      },
      {
        title: "Zprávy a synchronizace",
        paragraphs: [
          "Nostr relaye ukládají a předávají zprávy zašifrované pro účastníky. Servery Linky neuchovávají čitelnou historii konverzací. Příjemci si mohou uložit kopie. Evolu relaye synchronizují šifrovaná data mezi zařízeními. Mezi doporučené relaye patří nostr.linky.fit a evolu.linky.fit od Linky i nezávislé služby. Další můžeš přidat. Servery mohou vidět IP adresy, časy spojení a identifikátory, například veřejný klíč příjemce na Nostru.",
          "Služba Blossom od Primalu ukládá šifrované přílohy, šifrované fotky inzerátů a veřejné profilové fotky. Nahrávání může probíhat přes Linky. Při zobrazení zprávy se kvůli náhledu může celý odkaz automaticky odeslat službě Linky, která stránku načte a výsledek si může dočasně uložit. I soukromý odkaz může prozradit citlivé údaje.",
        ],
      },
      {
        title: "Co vidí ostatní",
        paragraphs: [
          "Veřejný klíč, profil, lightningová adresa a seznamy relayů mohou být na Nostru veřejné. Linky zobrazuje veřejné profily na webu. Pro vytvoření výchozího avataru dostane DiceBear veřejný klíč nebo náhodný identifikátor. Inzeráty se mohou dostat až ke kontaktům tvých kontaktů. Seznam důvěryhodných mintů ve výchozím nastavení sdílíš s kontakty. Sdílení upravíš v Nastavení a v sekci Minty.",
          "Nahlášením pošleš podepsané šifrované varování. Tvé současné i budoucí přímé kontakty kromě dotčené osoby uvidí, koho nebo co jsi nahlásil a že jsi to byl ty. Zprávy ani soubory se nepřikládají. Tým Linky tím neupozorníš. Tomu napiš přes Zpětnou vazbu.",
        ],
      },
      {
        title: "Platby",
        paragraphs: [
          "Nezávislé Cashu minty vydávají a proplácejí elektronickou hotovost. Minty a služby Lightning zpracovávají částky a faktury. Požadavky sítě Lightning mohou jít přes Linky. Služba adres @linky.fit eviduje veřejné klíče, jména, vybrané minty a platební požadavky. Kvůli podpoře starších verzí může držet elektronickou hotovost do vyzvednutí. Aplikace kontroluje příchozí platby také na npub.cash.",
          "U nabídek bankovních plateb sdílíš údaje o převodu s vybranými lidmi. Operátor on-chain převodů vidí adresy a částky a nakládá s prostředky. Bitcoinové transakce jsou veřejné.",
        ],
      },
      {
        title: "Volitelné funkce",
        paragraphs: [
          "Linky ukládá veřejné klíče s odběry oznámení nebo tokeny zařízení a časy připomínek. Oznámení doručují poskytovatelé prohlížečů, Expo, Apple nebo Google. V mobilní aplikaci mohou obsahovat tvůj veřejný klíč. Relaye mohou vidět, které klíče odebírají oznámení. Zařízení může zobrazit dešifrované náhledy. Oznámení vypni v Linky. Registrace se smaže po úspěšném odhlášení odběru nebo když ji poskytovatel označí za neplatnou.",
          "Fotoaparát slouží ke skenování QR kódů a focení. Návrhy při sdílení předávají systému údaje o kontaktech. Přes Bluetooth mohou kontakty zjistit, že jsi poblíž. Hovory využívají mikrofon a mohou procházet přes Linky. Oprávnění spravuješ v zařízení.",
        ],
      },
      {
        title: "Jak smazat svá data",
        paragraphs: [
          "Nejdřív zálohuj klíče a zajisti své prostředky. Nastavení → Odhlásit se vymaže místní data. Nesynchronizované změny můžeš ztratit. Historie na relayích, záznamy plateb u služeb a kopie u příjemců zůstanou. Při obnovení se synchronizovaná data mohou vrátit. Poskytovatelé mohou působit mimo EHP a mít vlastní pravidla uchovávání.",
          "Ohledně údajů u Linky včetně komunikace s podporou a provozních záznamů hostingu nám napiš na kontakt níže. Podle okolností můžeš žádat o přístup, opravu, výmaz, omezení zpracování či přenositelnost údajů, vznést námitku nebo odvolat souhlas. Stížnost můžeš podat u dozorového úřadu, například u českého ÚOOÚ. Nikdy neposílej klíče ani tokeny.",
        ],
        id: "how-to-delete-your-data",
      },
    ],
  },
  de: {
    title: "Datenschutzerklärung",
    sections: [
      {
        title: "Auf deinem Gerät",
        paragraphs: [
          "Linky speichert Schlüssel, Kontakte, Nachrichten und Wallet-Verlauf auf deinem Gerät. Lokale Diagnosedaten können lesbare Nachrichten enthalten. Dein Browser kann anbieten, den Wiederherstellungs-Seed im Passwortmanager zu speichern. Die Website merkt sich deine Einstellungen. Die Anmeldedemo nutzt ein fünf Minuten gültiges Cookie und prüft deinen öffentlichen Schlüssel.",
        ],
      },
      {
        title: "Nachrichten und Abgleich",
        paragraphs: [
          "Nostr-Relays speichern und übermitteln Nachrichten, die für die Beteiligten verschlüsselt sind. Linkys Server speichern keinen lesbaren Gesprächsverlauf. Empfänger können Kopien behalten. Evolu-Relays gleichen verschlüsselte Daten zwischen Geräten ab. Zu den empfohlenen Relays gehören nostr.linky.fit und evolu.linky.fit von Linky sowie unabhängige Dienste. Du kannst weitere hinzufügen. Server können IP-Adressen, Zeitpunkte und Kennungen wie den öffentlichen Schlüssel des Empfängers auf Nostr sehen.",
          "Primals Blossom-Dienst speichert verschlüsselte Anhänge, verschlüsselte Inseratsbilder und öffentliche Profilbilder. Uploads können über Linky laufen. Für eine Vorschau kann beim Anzeigen einer Nachricht der vollständige Link automatisch an Linky gehen. Linky ruft die Seite ab und kann das Ergebnis zwischenspeichern. Auch ein privater Link kann sensible Daten verraten.",
        ],
      },
      {
        title: "Was andere sehen",
        paragraphs: [
          "Dein öffentlicher Schlüssel, dein Profil, deine Lightning-Adresse und deine Relay-Listen können auf Nostr öffentlich sein. Linky zeigt öffentliche Profile im Web. Für Standardavatare erhält DiceBear einen öffentlichen Schlüssel oder eine zufällige Kennung. Inserate können Kontakte deiner Kontakte erreichen. Deine Kontakte sehen standardmäßig, welchen Mints du vertraust. Das Teilen kannst du in den Einstellungen und unter Mints ändern.",
          "Meldungen sind signierte, verschlüsselte Warnungen. Deine jetzigen und künftigen direkten Kontakte außer der betroffenen Person sehen, wen oder was du gemeldet hast und dass die Meldung von dir stammt. Nachrichten und Dateien werden nicht mitgeschickt. Das Linky-Team erreichst du über Feedback. Die Meldefunktion benachrichtigt es nicht.",
        ],
      },
      {
        title: "Zahlungen",
        paragraphs: [
          "Unabhängige Cashu-Mints geben digitales Bargeld aus und lösen es ein. Mints und Lightning-Dienste verarbeiten Beträge und Rechnungen. Linky kann Lightning-Anfragen weiterleiten. Der Adressdienst für @linky.fit speichert öffentliche Schlüssel, Namen, die gewählte Mint und Zahlungsanfragen. Der Dienst für ältere App-Versionen kann digitales Bargeld bis zum Abruf verwahren. Die App fragt auch npub.cash nach Zahlungen ab.",
          "Bei Angeboten für Banküberweisungen sehen ausgewählte Personen die Überweisungsdaten. Bei On-Chain-Überweisungen sieht der Betreiber Adressen und Beträge und nimmt Gelder entgegen. Bitcoin-Transaktionen sind öffentlich.",
        ],
      },
      {
        title: "Optionale Funktionen",
        paragraphs: [
          "Linky speichert öffentliche Schlüssel mit Push-Abos oder Gerätetokens und Erinnerungszeiten. Browseranbieter, Expo, Apple oder Google stellen Benachrichtigungen zu. Auf dem Handy können diese deinen öffentlichen Schlüssel enthalten. Relays können erkennen, welche Schlüssel Benachrichtigungen erhalten. Dein Gerät kann entschlüsselte Vorschauen anzeigen. Schalte Benachrichtigungen in Linky aus. Nach erfolgreicher Abmeldung oder einer Ungültigkeitsmeldung des Anbieters wird die Registrierung gelöscht.",
          "Die Kamera dient zum Scannen von QR-Codes und für Fotos. Das System erhält Kontaktdaten für Vorschläge beim Teilen. Über Bluetooth können Kontakte in der Nähe deine Anwesenheit erkennen. Anrufe nutzen das Mikrofon und können über Linky laufen. Berechtigungen verwaltest du auf deinem Gerät.",
        ],
      },
      {
        title: "So löschst du deine Daten",
        paragraphs: [
          "Sichere zuerst Schlüssel und Guthaben. Einstellungen → Abmelden löscht lokale Daten. Nicht synchronisierte Änderungen können verloren gehen. Relay-Verläufe, Zahlungsdaten bei Diensten und Kopien bei Empfängern bleiben davon unberührt. Synchronisierte Daten können bei einer Wiederherstellung zurückkehren. Anbieter können außerhalb des EWR tätig sein und eigene Speicherfristen haben.",
          "Schreib uns über den Kontakt unten zu Daten bei Linky, etwa Supportanfragen und Hosting-Protokollen. Je nach Fall kannst du Auskunft, Berichtigung, Löschung, Einschränkung oder Datenübertragbarkeit verlangen, widersprechen oder eine Einwilligung widerrufen. Du kannst dich bei einer Datenschutzaufsicht beschweren, etwa beim tschechischen ÚOOÚ. Schicke keine Schlüssel oder Tokens.",
        ],
        id: "how-to-delete-your-data",
      },
    ],
  },
  sk: {
    title: "Ochrana súkromia",
    sections: [
      {
        title: "Na tvojom zariadení",
        paragraphs: [
          "Linky ukladá kľúče, kontakty, správy a históriu peňaženky na tvojom zariadení. Miestna diagnostika môže obsahovať čitateľné správy. Prehliadač môže ponúknuť uloženie obnovovacieho seedu do správcu hesiel. Web si pamätá tvoje nastavenia. Ukážka prihlásenia používa päťminútovú cookie a overuje tvoj verejný kľúč.",
        ],
      },
      {
        title: "Správy a synchronizácia",
        paragraphs: [
          "Nostr relaye ukladajú a odovzdávajú správy zašifrované pre účastníkov. Servery Linky neuchovávajú čitateľnú históriu konverzácií. Príjemcovia si môžu uložiť kópie. Evolu relaye synchronizujú šifrované údaje medzi zariadeniami. Medzi odporúčané relaye patria nostr.linky.fit a evolu.linky.fit od Linky aj nezávislé služby. Ďalšie môžeš pridať. Servery môžu vidieť IP adresy, časy spojení a identifikátory, napríklad verejný kľúč príjemcu na Nostre.",
          "Služba Blossom od Primalu ukladá šifrované prílohy, šifrované fotky inzerátov a verejné profilové fotky. Nahrávanie môže prebiehať cez Linky. Pri zobrazení správy sa kvôli náhľadu môže celý odkaz automaticky odoslať službe Linky, ktorá stránku načíta a výsledok môže dočasne uložiť. Aj súkromný odkaz môže prezradiť citlivé údaje.",
        ],
      },
      {
        title: "Čo vidia ostatní",
        paragraphs: [
          "Verejný kľúč, profil, lightningová adresa a zoznamy relayov môžu byť na Nostre verejné. Linky zobrazuje verejné profily na webe. Na vytvorenie predvoleného avatara dostane DiceBear verejný kľúč alebo náhodný identifikátor. Inzeráty sa môžu dostať ku kontaktom tvojich kontaktov. Zoznam dôveryhodných mintov predvolene zdieľaš s kontaktmi. Zdieľanie upravíš v Nastaveniach a v sekcii Minty.",
          "Nahlásením odošleš podpísané šifrované varovanie. Tvoje súčasné aj budúce priame kontakty okrem dotknutej osoby uvidia, koho alebo čo si nahlásil a že si to bol ty. Správy ani súbory sa neprikladajú. Tím Linky tým neupozorníš. Tomu napíš cez Spätnú väzbu.",
        ],
      },
      {
        title: "Platby",
        paragraphs: [
          "Nezávislé Cashu minty vydávajú a vyplácajú elektronickú hotovosť. Minty a služby Lightning spracúvajú sumy a faktúry. Požiadavky siete Lightning môžu ísť cez Linky. Služba adries @linky.fit eviduje verejné kľúče, mená, vybrané minty a platobné požiadavky. Pre podporu starších verzií môže držať elektronickú hotovosť do vyzdvihnutia. Aplikácia kontroluje prichádzajúce platby aj na npub.cash.",
          "Pri ponukách bankových platieb zdieľaš údaje o prevode s vybranými ľuďmi. Operátor on-chain prevodov vidí adresy a sumy a nakladá s prostriedkami. Bitcoinové transakcie sú verejné.",
        ],
      },
      {
        title: "Voliteľné funkcie",
        paragraphs: [
          "Linky ukladá verejné kľúče s odbermi oznámení alebo tokenmi zariadení a časy pripomienok. Oznámenia doručujú poskytovatelia prehliadačov, Expo, Apple alebo Google. V mobilnej aplikácii môžu obsahovať tvoj verejný kľúč. Relaye môžu vidieť, ktoré kľúče odoberajú oznámenia. Zariadenie môže zobraziť dešifrované náhľady. Oznámenia vypni v Linky. Registrácia sa vymaže po úspešnom odhlásení odberu alebo keď ju poskytovateľ označí za neplatnú.",
          "Fotoaparát slúži na skenovanie QR kódov a fotenie. Návrhy pri zdieľaní odovzdávajú systému údaje o kontaktoch. Cez Bluetooth môžu kontakty zistiť, že si nablízku. Hovory využívajú mikrofón a môžu prechádzať cez Linky. Oprávnenia spravuješ v zariadení.",
        ],
      },
      {
        title: "Ako zmazať svoje dáta",
        paragraphs: [
          "Najprv zálohuj kľúče a zaisti svoje prostriedky. Nastavenia → Odhlásiť sa vymaže miestne údaje. Nesynchronizované zmeny môžeš stratiť. História na relayoch, záznamy platieb u služieb a kópie u príjemcov zostanú. Pri obnove sa synchronizované údaje môžu vrátiť. Poskytovatelia môžu pôsobiť mimo EHP a mať vlastné pravidlá uchovávania.",
          "O údajoch v Linky vrátane komunikácie s podporou a prevádzkových záznamov hostingu nám napíš na kontakt nižšie. Podľa okolností môžeš žiadať o prístup, opravu, vymazanie, obmedzenie spracovania či prenosnosť údajov, namietať alebo odvolať súhlas. Sťažnosť môžeš podať dozornému orgánu, napríklad českému ÚOOÚ. Nikdy neposielaj kľúče ani tokeny.",
        ],
        id: "how-to-delete-your-data",
      },
    ],
  },
};

renderSitePage(<PolicyPage copy={copy} />);
