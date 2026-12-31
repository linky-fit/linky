import { Text } from "@linky-fit/ui";
import { renderSitePage } from "../renderSitePage";
import { PolicyPage } from "./PolicyPage";

const deletionLink = (
  <Text
    render={<a href="https://linky.fit/delete-account" />}
    color="$accentText"
    bold
  >
    linky.fit/delete-account
  </Text>
);

const copy = {
  en: {
    title: "Privacy Policy",
    sections: [
      {
        title: "On your device",
        paragraphs: [
          "Linky stores keys, contacts, messages and wallet history on your device. Local diagnostics can show message text. Your browser may offer to save your recovery seed.",
          "The site remembers preferences. The login demo checks your public key and uses a five-minute cookie.",
        ],
      },
      {
        title: "Private messages",
        paragraphs: [
          "Nostr relays store and deliver encrypted messages. Evolu relays sync encrypted data. Linky runs some relays. Others are independent. Relays see IP addresses and connection times. Nostr relays can see recipients’ public keys.",
          "Linky’s servers don’t store readable chats. For link previews, the app may automatically send Linky the full URL, even from a private message. Linky may cache the preview.",
        ],
      },
      {
        title: "Photos and public information",
        paragraphs: [
          "Primal’s Blossom service hosts encrypted attachments and encrypted listing photos. Profile photos are public on the same service. Uploads may pass through Linky. DiceBear gets a public key or random ID for default avatars.",
          "Your profile, public key, Lightning address and relay lists may be public on Nostr. Linky displays public profiles online.",
        ],
      },
      {
        title: "Your contacts",
        paragraphs: [
          "By default, Linky also saves a list of your contacts’ public keys on Nostr, encrypted to your identity. Apps with access to your private key can read it. Relays see when you update the list and its approximate size. Turn this off in Settings to replace the list with an empty one. Relays may keep older copies.",
          "Listings can reach contacts of contacts. By default, contacts see your trusted mints. Adjust sharing in Settings and Mints.",
          "Your current and future contacts can see who filed a report and which person or listing it concerns. Neither the reported person nor the Linky team receives it. Reports are encrypted and include no messages or files. Use Feedback to reach Linky.",
        ],
      },
      {
        title: "Payments",
        paragraphs: [
          "Independent Cashu mints issue and redeem ecash. Mints and Lightning services see amounts and invoices. The app checks npub.cash for payments. Lightning requests may pass through Linky.",
          "To route payments, Linky links your registered @linky.fit name and mint choice to your public key. Anyone can look up the key by name. Your npub address uses the key directly. Linky records invoices, amounts and payment status and may hold ecash until claimed. Bank offers share transfer details with people you select.",
          "Deletion removes the name and settings. To prevent reuse, Linky permanently keeps separate hashes of the name and key. It deletes spent claims and removes the recipient key and zap data from issued quotes. Invoice verification records and key-linked records for possible late payments and claim recovery have no fixed deletion date.",
        ],
      },
      {
        title: "Notifications",
        paragraphs: [
          "Linky stores your public key, reminder times and push subscription or device token. Browser providers, Expo, Apple or Google deliver alerts. Mobile alerts may include your public key. Your device may display message text.",
          "Turn off alerts in Linky to unsubscribe. Linky removes registrations when you successfully unsubscribe or the provider marks them invalid.",
        ],
      },
      {
        title: "Device permissions",
        paragraphs: [
          "Linky uses the camera for QR codes and photos. Calls use the microphone and may pass through Linky. For sharing suggestions, your device’s operating system gets contact details. With Beacon on, mutual contacts can see when you’re nearby over Bluetooth. While Linky is open, anyone scanning nearby can also read your public key (npub). Manage permissions on your device.",
        ],
      },
      {
        title: "How to delete your data",
        paragraphs: [
          "Back up your keys. Settings → Log out clears only this device’s Linky data. Unsynced changes may be lost. Synced data can return when you restore.",
          <span key="delete-account">
            Account deletion requires an updated app and updated push and
            Lightning address services. Where available, go to Settings →
            Security → Delete account or follow the web instructions at{" "}
            {deletionLink}.
          </span>,
          "First sync and close Linky on other devices, settle payments and empty every mint. Stop using your Lightning address. Deletion moves no funds.",
          "Linky syncs deletion of contacts, messages and settings to updated devices on the same Evolu relays, removes push registrations for your identity and clears local Linky data. A permanent deletion record prevents reopening Linky with the same seed.",
          "Keep your seed for Fazole. Shared wallet and transaction records, Fazole settings and support chats remain. Your device signs a request to stop new payments to your @linky.fit name and npub. Other providers’ addresses are unaffected.",
          "Encrypted relay history has no guaranteed deletion date. Older or offline devices, Nostr relays, payment services and recipients may keep copies, including profiles and files. Providers may operate outside the EEA and set their own retention periods.",
        ],
        id: "how-to-delete-your-data",
      },
      {
        title: "Your rights",
        paragraphs: [
          "Contact us about your personal data. Where applicable, you can request access, correction, deletion, restriction or portability, object to processing or withdraw consent. You can complain to a data protection authority. Never send private keys or tokens.",
        ],
      },
    ],
  },
  cs: {
    title: "Ochrana soukromí",
    sections: [
      {
        title: "Na tvém zařízení",
        paragraphs: [
          "Linky ukládá klíče, kontakty, zprávy a historii peněženky na tvém zařízení. Místní diagnostika může zobrazit text zpráv. Prohlížeč může nabídnout uložení obnovovacího seedu.",
          "Web si pamatuje tvá nastavení. Ukázka přihlášení ověřuje veřejný klíč a používá cookie na pět minut.",
        ],
      },
      {
        title: "Soukromé zprávy",
        paragraphs: [
          "Nostr relaye ukládají a doručují šifrované zprávy. Evolu relaye synchronizují šifrovaná data. Některé relaye provozuje Linky, jiné jsou nezávislé. Vidí IP adresy a časy připojení. Nostr relaye mohou vidět veřejné klíče příjemců.",
          "Servery Linky neukládají čitelný obsah konverzací. Kvůli náhledu se ale může celý odkaz ze soukromé zprávy automaticky odeslat službě Linky, která náhled načte a může ho dočasně uložit.",
        ],
      },
      {
        title: "Fotky a veřejné údaje",
        paragraphs: [
          "Služba Blossom od Primalu ukládá šifrované přílohy a šifrované fotky inzerátů i veřejné profilové fotky. Nahrávání může probíhat přes Linky. Pro výchozí avatar dostane DiceBear veřejný klíč nebo náhodný identifikátor.",
          "Profil, veřejný klíč, lightningová adresa a seznamy relayů mohou být na Nostru veřejné. Linky zobrazuje veřejné profily na webu.",
        ],
      },
      {
        title: "Tvé kontakty",
        paragraphs: [
          "Linky ve výchozím nastavení ukládá seznam veřejných klíčů tvých kontaktů i na Nostr. Šifruje ho pro tvou identitu. Aplikace s přístupem k tvému soukromému klíči ho mohou přečíst. Relaye vidí čas změn a přibližnou velikost seznamu. Když ukládání v Nastavení vypneš, Linky seznam nahradí prázdným. Na relayích mohou zůstat starší kopie.",
          "Inzeráty se mohou dostat až ke kontaktům tvých kontaktů. Ve výchozím nastavení kontakty vidí tvé důvěryhodné minty. Sdílení upravíš v Nastavení a v sekci Minty.",
          "Ze šifrovaného nahlášení se tvé současné i budoucí kontakty dozvědí, kdo nahlásil koho nebo který inzerát. Nahlášená osoba ani tým Linky ho nedostanou. Zprávy ani soubory se nepřikládají. Týmu Linky napiš přes Zpětnou vazbu.",
        ],
      },
      {
        title: "Platby",
        paragraphs: [
          "Nezávislé Cashu minty vydávají a proplácejí elektronickou hotovost. Minty a služby Lightning vidí částky a faktury. Linky může předávat požadavky sítě Lightning a kontroluje příchozí platby na npub.cash.",
          "Pro směrování plateb Linky propojí registrované jméno u @linky.fit a volbu mintu s tvým veřejným klíčem. Podle jména ho může kdokoli vyhledat. Adresa npub používá klíč přímo. Linky eviduje faktury, částky a stav plateb a může držet ecash do vyzvednutí. U nabídek bankovních plateb sdílíš údaje o převodu s vybranými lidmi.",
          "Při smazání účtu Linky odstraní jméno a nastavení. Aby nešlo adresy znovu použít, trvale uchová oddělené otisky jména a klíče. Smaže utracené nároky a z dokladů o vydání ecash odstraní klíč příjemce a údaje o zapech. Záznamy pro ověření faktur a záznamy spojené s klíčem pro pozdní platby a obnovu nároků nemají pevnou lhůtu smazání.",
        ],
      },
      {
        title: "Oznámení",
        paragraphs: [
          "Linky ukládá veřejný klíč, časy připomínek a odběr oznámení nebo token zařízení. Oznámení doručují poskytovatelé prohlížečů, Expo, Apple nebo Google. Mobilní oznámení mohou obsahovat veřejný klíč. Zařízení může zobrazit text zprávy.",
          "Oznámení vypneš v Linky. Registrace se smaže po úspěšném odhlášení odběru nebo když ji poskytovatel označí za neplatnou.",
        ],
      },
      {
        title: "Oprávnění zařízení",
        paragraphs: [
          "Fotoaparát slouží ke skenování QR kódů a focení. Hovory využívají mikrofon a mohou procházet přes Linky. Návrhy při sdílení předávají systému údaje o kontaktech. Když zapneš maják, vzájemné kontakty přes Bluetooth poznají, že jsi poblíž. Dokud máš Linky otevřené, může si při vyhledávání kdokoli v okolí přečíst i tvůj veřejný klíč (npub). Oprávnění spravuješ v zařízení.",
        ],
      },
      {
        title: "Jak smazat svá data",
        paragraphs: [
          "Zálohuj si klíče. Nastavení → Odhlásit se smaže data Linky jen na tomto zařízení. Nesynchronizované změny můžeš ztratit. Při obnově se synchronizovaná data mohou vrátit.",
          <span key="delete-account">
            Smazání účtu vyžaduje aktualizovanou aplikaci i služby oznámení a
            lightningových adres. Pokud je dostupné, otevři Nastavení →
            Zabezpečení → Smazat účet nebo postupuj podle návodu na{" "}
            {deletionLink}.
          </span>,
          "Nejdřív synchronizuj a zavři Linky na ostatních zařízeních, dokonči platby a vyber peníze ze všech mintů. Přestaň používat svou lightningovou adresu. Smazáním se peníze nepřesunou.",
          "Linky synchronizuje smazání kontaktů, zpráv a nastavení s aktualizovanými aplikacemi na stejných relayích Evolu, odstraní registrace oznámení pro tvou identitu a smaže místní data. Trvalý záznam o smazání zabrání opětovnému přihlášení do Linky se stejným seedem.",
          "Seed si nech pro Fazole. Zůstanou sdílené záznamy peněženky a transakcí, nastavení Fazole a konverzace s podporou Fazole. Zařízení podepíše žádost o zastavení nových plateb na tvé jméno i npub u @linky.fit. Adres u jiných služeb se to netýká.",
          "Termín smazání šifrované historie na relayích není zaručen. Starší nebo odpojená zařízení, relaye Nostr, platební služby a příjemci si mohou ponechat kopie včetně profilů a souborů. Poskytovatelé mohou působit mimo EHP a určovat si vlastní dobu uchovávání údajů.",
        ],
        id: "how-to-delete-your-data",
      },
      {
        title: "Tvá práva",
        paragraphs: [
          "Ohledně osobních údajů nám napiš. Podle okolností můžeš žádat o přístup, opravu, výmaz, omezení zpracování či přenositelnost údajů, vznést námitku nebo odvolat souhlas. Stížnost můžeš podat u dozorového úřadu. Nikdy neposílej soukromé klíče ani tokeny.",
        ],
      },
    ],
  },
  de: {
    title: "Datenschutz\u00aderklärung",
    sections: [
      {
        title: "Auf deinem Gerät",
        paragraphs: [
          "Linky speichert Schlüssel, Kontakte, Nachrichten und den Zahlungsverlauf auf deinem Gerät. Lokale Diagnoseprotokolle können Nachrichtentexte enthalten. Dein Browser kann anbieten, deinen Wiederherstellungsseed zu speichern.",
          "Die Website merkt sich deine Einstellungen. Die Anmeldedemo prüft deinen öffentlichen Schlüssel und nutzt ein Cookie für fünf Minuten.",
        ],
      },
      {
        title: "Private Nachrichten",
        paragraphs: [
          "Nostr-Relays speichern und übermitteln verschlüsselte Nachrichten. Evolu-Relays gleichen verschlüsselte Daten ab. Einige Relays betreibt Linky, andere sind unabhängig. Sie sehen IP-Adressen und Verbindungszeiten. Nostr-Relays können öffentliche Schlüssel der Empfänger sehen.",
          "Linkys Server speichern keine lesbaren Chats. Für eine Vorschau kann die App die vollständige URL aus einer privaten Nachricht automatisch an Linky senden. Linky kann die Vorschau abrufen und zwischenspeichern.",
        ],
      },
      {
        title: "Fotos und öffentliche Daten",
        paragraphs: [
          "Primals Blossom-Dienst speichert verschlüsselte Anhänge und verschlüsselte Angebotsfotos sowie öffentliche Profilbilder. Uploads können über Linky laufen. Für Standardbilder erhält DiceBear einen öffentlichen Schlüssel oder eine zufällige Kennung.",
          "Profil, öffentlicher Schlüssel, Lightning-Adresse und Relay-Listen können auf Nostr öffentlich sein. Linky zeigt öffentliche Profile im Web.",
        ],
      },
      {
        title: "Deine Kontakte",
        paragraphs: [
          "Linky speichert die öffentlichen Schlüssel deiner Kontakte standardmäßig auch als Liste auf Nostr, verschlüsselt für deine Identität. Apps mit Zugriff auf deinen privaten Schlüssel können sie lesen. Relays sehen den Zeitpunkt der Änderungen und die ungefähre Größe der Liste. Schaltest du das Speichern in den Einstellungen aus, ersetzt Linky die Liste durch eine leere. Relays können ältere Kopien behalten.",
          "Angebote können auch Kontakte deiner Kontakte erreichen. Deine Kontakte sehen standardmäßig, welchen Mints du vertraust. Die Freigabe änderst du unter Einstellungen und Mints.",
          "Verschlüsselte Meldungen zeigen deinen heutigen und künftigen Kontakten, wer wen oder welches Angebot gemeldet hat. Weder die gemeldete Person noch das Linky-Team erhält die Meldung. Nachrichten und Dateien werden nicht mitgeschickt. Linky erreichst du über Feedback.",
        ],
      },
      {
        title: "Zahlungen",
        paragraphs: [
          "Unabhängige Cashu-Mints geben Ecash aus und lösen es ein. Mints und Lightning-Dienste sehen Beträge und Rechnungen. Linky kann Lightning-Anfragen weiterleiten und prüft Zahlungseingänge bei npub.cash.",
          "Für die Zustellung von Zahlungen verknüpft Linky deinen registrierten Namen bei @linky.fit und die Mint-Auswahl mit deinem öffentlichen Schlüssel. Jeder kann ihn über den Namen abfragen. Die npub-Adresse verwendet ihn direkt. Linky speichert Rechnungen, Beträge und Zahlungsstatus und kann Ecash bis zur Abholung halten. Bei Angeboten für Banküberweisungen teilst du Überweisungsdaten mit ausgewählten Personen.",
          "Linky löscht Namen und Einstellungen bei der Kontolöschung. Getrennte Hashwerte von Name und Schlüssel verhindern dauerhaft die Wiederverwendung. Linky löscht eingelöste Ansprüche und entfernt Empfängerschlüssel und Zap-Daten aus Einträgen für ausgegebenes Ecash. Für Rechnungsprüfungen und für schlüsselgebundene Daten zu verspäteten Zahlungen und zur Wiederherstellung von Ansprüchen gibt es keine feste Löschfrist.",
        ],
      },
      {
        title: "Benachrichtigungen",
        paragraphs: [
          "Linky speichert deinen öffentlichen Schlüssel, Erinnerungszeiten und dein Push-Abo oder Gerätetoken. Browseranbieter, Expo, Apple oder Google stellen Benachrichtigungen zu. Auf Mobilgeräten können sie deinen öffentlichen Schlüssel enthalten. Dein Gerät kann Nachrichtentexte anzeigen.",
          "Schalte Benachrichtigungen in Linky aus. Die Registrierung wird bei erfolgreicher Abmeldung gelöscht oder wenn der Anbieter sie für ungültig erklärt.",
        ],
      },
      {
        title: "Geräteberechtigungen",
        paragraphs: [
          "Die Kamera scannt QR-Codes und macht Fotos. Anrufe nutzen das Mikrofon und können über Linky laufen. Für Vorschläge beim Teilen erhält dein System Kontaktdaten. Bei aktivem Beacon sehen gegenseitige Kontakte über Bluetooth, wenn du in der Nähe bist. Solange Linky geöffnet ist, kann jeder in der Nähe beim Scannen auch deinen öffentlichen Schlüssel (npub) lesen. Berechtigungen verwaltest du auf deinem Gerät.",
        ],
      },
      {
        title: "So löschst du deine Daten",
        paragraphs: [
          "Sichere deine Schlüssel. Einstellungen → Abmelden löscht die Linky-Daten nur auf diesem Gerät. Nicht synchronisierte Änderungen können verloren gehen. Synchronisierte Daten können bei einer Wiederherstellung zurückkehren.",
          <span key="delete-account">
            Die Kontolöschung setzt eine aktualisierte App sowie aktualisierte
            Dienste für Push und Lightning-Adressen voraus. Wenn sie verfügbar
            ist, öffne Einstellungen → Sicherheit → Konto löschen oder folge der
            Anleitung auf {deletionLink}.
          </span>,
          "Synchronisiere und schließe Linky zuerst auf anderen Geräten, schließe Zahlungen ab und leere alle Mints. Nutze deine Lightning-Adresse nicht mehr. Die Löschung überträgt kein Geld.",
          "Linky synchronisiert die Löschung von Kontakten, Nachrichten und Einstellungen mit aktuellen Apps auf denselben Evolu-Relays, entfernt die Push-Registrierungen deiner Identität und löscht die lokalen Daten. Ein dauerhafter Löschvermerk verhindert die erneute Anmeldung bei Linky mit demselben Seed.",
          "Behalte deinen Seed für Fazole. Gemeinsame Wallet- und Transaktionsdaten sowie Einstellungen und Supportchats von Fazole bleiben erhalten. Dein Gerät signiert die Anfrage, neue Zahlungen an deinen Namen und deinen npub bei @linky.fit zu stoppen. Andere Anbieter bleiben unberührt.",
          "Für die Löschung des verschlüsselten Verlaufs auf Relays gibt es keine garantierte Frist. Alte oder nicht verbundene Geräte, Nostr-Relays, Zahlungsdienste und Empfänger können Kopien von Profilen, Dateien und anderen Daten behalten. Anbieter können außerhalb des EWR tätig sein und eigene Speicherfristen festlegen.",
        ],
        id: "how-to-delete-your-data",
      },
      {
        title: "Deine Rechte",
        paragraphs: [
          "Schreib uns zu deinen personenbezogenen Daten. Je nach Fall kannst du Auskunft, Berichtigung, Löschung, Einschränkung oder Datenübertragbarkeit verlangen, der Verarbeitung widersprechen oder deine Einwilligung widerrufen. Du kannst dich bei einer Datenschutzaufsichtsbehörde beschweren. Sende niemals private Schlüssel oder Token.",
        ],
      },
    ],
  },
  sk: {
    title: "Ochrana súkromia",
    sections: [
      {
        title: "Na tvojom zariadení",
        paragraphs: [
          "Linky ukladá kľúče, kontakty, správy a históriu peňaženky na tvojom zariadení. Miestna diagnostika môže zobraziť text správ. Prehliadač môže ponúknuť uloženie obnovovacieho seedu.",
          "Web si pamätá tvoje nastavenia. Ukážka prihlásenia overuje verejný kľúč a používa cookie na päť minút.",
        ],
      },
      {
        title: "Súkromné správy",
        paragraphs: [
          "Nostr relaye ukladajú a doručujú šifrované správy. Evolu relaye synchronizujú šifrované údaje. Niektoré relaye prevádzkuje Linky, iné sú nezávislé. Vidia IP adresy a časy pripojenia. Nostr relaye môžu vidieť verejné kľúče príjemcov.",
          "Servery Linky neukladajú čitateľný obsah rozhovorov. Kvôli náhľadu sa však môže celý odkaz zo súkromnej správy automaticky odoslať službe Linky, ktorá náhľad načíta a môže ho dočasne uložiť.",
        ],
      },
      {
        title: "Fotky a verejné údaje",
        paragraphs: [
          "Služba Blossom od Primalu ukladá šifrované prílohy a šifrované fotky inzerátov aj verejné profilové fotky. Nahrávanie môže prebiehať cez Linky. Pre predvolený avatar dostane DiceBear verejný kľúč alebo náhodný identifikátor.",
          "Profil, verejný kľúč, lightningová adresa a zoznamy relayov môžu byť na Nostre verejné. Linky zobrazuje verejné profily na webe.",
        ],
      },
      {
        title: "Tvoje kontakty",
        paragraphs: [
          "Linky predvolene ukladá zoznam verejných kľúčov tvojich kontaktov aj na Nostr. Šifruje ho pre tvoju identitu. Aplikácie s prístupom k tvojmu súkromnému kľúču ho môžu prečítať. Relaye vidia čas zmien a približnú veľkosť zoznamu. Keď ukladanie v Nastaveniach vypneš, Linky zoznam nahradí prázdnym. Na relayoch môžu zostať staršie kópie.",
          "Inzeráty sa môžu dostať až ku kontaktom tvojich kontaktov. Tvoje kontakty predvolene vidia minty, ktorým dôveruješ. Zdieľanie upravíš v Nastaveniach a v časti Minty.",
          "Zo šifrovaného nahlásenia sa tvoje súčasné aj budúce kontakty dozvedia, kto nahlásil koho alebo ktorý inzerát. Nahlásená osoba ani tím Linky ho nedostanú. Správy ani súbory sa neprikladajú. Tímu Linky napíš cez Spätnú väzbu.",
        ],
      },
      {
        title: "Platby",
        paragraphs: [
          "Nezávislé Cashu minty vydávajú a vyplácajú elektronickú hotovosť. Minty a služby Lightning vidia sumy a faktúry. Linky môže preposielať požiadavky siete Lightning a kontroluje prichádzajúce platby na npub.cash.",
          "Na smerovanie platieb Linky prepojí registrované meno u @linky.fit a voľbu mintu s tvojím verejným kľúčom. Podľa mena ho môže ktokoľvek vyhľadať. Adresa npub používa kľúč priamo. Linky eviduje faktúry, sumy a stav platieb a môže držať ecash do vyzdvihnutia. Pri ponukách bankových platieb zdieľaš údaje o prevode s vybranými ľuďmi.",
          "Pri odstránení účtu Linky odstráni meno a nastavenia. Aby sa adresy nedali znova použiť, natrvalo uchová oddelené odtlačky mena a kľúča. Vymaže minuté nároky a z dokladov o vydaní ecash odstráni kľúč príjemcu a údaje o zapoch. Záznamy na overenie faktúr a záznamy prepojené s kľúčom na oneskorené platby a obnovu nárokov nemajú pevnú lehotu odstránenia.",
        ],
      },
      {
        title: "Oznámenia",
        paragraphs: [
          "Linky ukladá verejný kľúč, časy pripomienok a odber oznámení alebo token zariadenia. Oznámenia doručujú poskytovatelia prehliadačov, Expo, Apple alebo Google. Mobilné oznámenia môžu obsahovať verejný kľúč. Zariadenie môže zobraziť text správy.",
          "Oznámenia vypneš v Linky. Registrácia sa vymaže po úspešnom odhlásení odberu alebo keď ju poskytovateľ označí za neplatnú.",
        ],
      },
      {
        title: "Povolenia zariadenia",
        paragraphs: [
          "Fotoaparát slúži na skenovanie QR kódov a fotenie. Hovory využívajú mikrofón a môžu prechádzať cez Linky. Návrhy pri zdieľaní odovzdávajú systému údaje o kontaktoch. Keď zapneš maják, vzájomné kontakty cez Bluetooth zistia, že si nablízku. Kým máš Linky otvorené, môže si pri vyhľadávaní ktokoľvek v okolí prečítať aj tvoj verejný kľúč (npub). Povolenia spravuješ v zariadení.",
        ],
      },
      {
        title: "Ako zmazať svoje dáta",
        paragraphs: [
          "Zálohuj si kľúče. Nastavenia → Odhlásiť sa vymaže údaje Linky iba na tomto zariadení. Nesynchronizované zmeny môžeš stratiť. Pri obnove sa synchronizované údaje môžu vrátiť.",
          <span key="delete-account">
            Odstránenie účtu vyžaduje aktualizovanú aplikáciu aj služby oznámení
            a lightningových adries. Ak je dostupné, otvor Nastavenia →
            Zabezpečenie → Odstrániť účet alebo postupuj podľa návodu na{" "}
            {deletionLink}.
          </span>,
          "Najprv synchronizuj a zavri Linky na ostatných zariadeniach, dokonči platby a vyber peniaze zo všetkých mintov. Prestaň používať svoju lightningovú adresu. Odstránením sa peniaze nepresunú.",
          "Linky synchronizuje odstránenie kontaktov, správ a nastavení s aktualizovanými aplikáciami na rovnakých relayoch Evolu, odstráni registrácie oznámení pre tvoju identitu a vymaže miestne údaje. Trvalý záznam o odstránení zabráni opätovnému prihláseniu do Linky s rovnakým seedom.",
          "Seed si nechaj pre Fazole. Zostanú zdieľané záznamy peňaženky a transakcií, nastavenia Fazole a konverzácie s podporou Fazole. Zariadenie podpíše žiadosť o zastavenie nových platieb na tvoje meno aj npub u @linky.fit. Adries u iných služieb sa to netýka.",
          "Termín vymazania šifrovanej histórie na relayoch nie je zaručený. Staršie alebo odpojené zariadenia, relaye Nostr, platobné služby a príjemcovia si môžu ponechať kópie vrátane profilov a súborov. Poskytovatelia môžu pôsobiť mimo EHP a určovať si vlastnú dobu uchovávania údajov.",
        ],
        id: "how-to-delete-your-data",
      },
      {
        title: "Tvoje práva",
        paragraphs: [
          "Ohľadom osobných údajov nám napíš. Podľa okolností môžeš žiadať o prístup, opravu, výmaz, obmedzenie spracúvania či prenosnosť údajov, namietať proti spracúvaniu alebo odvolať súhlas. Sťažnosť môžeš podať dozornému orgánu. Nikdy neposielaj súkromné kľúče ani tokeny.",
        ],
      },
    ],
  },
};

renderSitePage(<PolicyPage copy={copy} />);
