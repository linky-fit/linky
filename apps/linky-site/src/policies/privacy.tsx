import { renderSitePage } from "../renderSitePage";
import { PolicyPage } from "./PolicyPage";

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
          "Listings can reach contacts of contacts. By default, contacts see your trusted mints. Adjust sharing in Settings and Mints.",
          "Your current and future contacts can see who filed a report and which person or listing it concerns. Neither the reported person nor the Linky team receives it. Reports are encrypted and include no messages or files. Use Feedback to reach Linky.",
        ],
      },
      {
        title: "Payments",
        paragraphs: [
          "Independent Cashu mints issue and redeem ecash. Mints and Lightning services see amounts and invoices. The app checks npub.cash for payments. Lightning requests may pass through Linky.",
          "The @linky.fit Lightning address service records names, public keys, mint choices and payment quotes. It can hold incoming ecash until claimed. Bank offers share transfer details with people you select.",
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
          "Linky uses the camera for QR codes and photos. Calls use the microphone and may pass through Linky. For sharing suggestions, your device’s operating system gets contact details. Bluetooth can reveal your presence to nearby contacts. Manage permissions on your device.",
        ],
      },
      {
        title: "How to delete your data",
        paragraphs: [
          "Secure your funds and back up your keys first. Settings → Log out clears local data. Unsynced changes may be lost. Synced data can return when restored.",
          "Relays, payment services and recipients may keep copies. Providers may operate outside the EEA and set their own retention periods.",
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
          "Inzeráty se mohou dostat až ke kontaktům tvých kontaktů. Ve výchozím nastavení kontakty vidí tvé důvěryhodné minty. Sdílení upravíš v Nastavení a v sekci Minty.",
          "Ze šifrovaného nahlášení se tvé současné i budoucí kontakty dozvědí, kdo nahlásil koho nebo který inzerát. Nahlášená osoba ani tým Linky ho nedostanou. Zprávy ani soubory se nepřikládají. Týmu Linky napiš přes Zpětnou vazbu.",
        ],
      },
      {
        title: "Platby",
        paragraphs: [
          "Nezávislé Cashu minty vydávají a proplácejí elektronickou hotovost. Minty a služby Lightning vidí částky a faktury. Linky může předávat požadavky sítě Lightning a kontroluje příchozí platby na npub.cash.",
          "Služba @linky.fit eviduje jména, veřejné klíče, vybrané minty a platební požadavky. Příchozí elektronickou hotovost může držet do vyzvednutí. U nabídek bankovních plateb sdílíš údaje o převodu s vybranými lidmi.",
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
          "Fotoaparát slouží ke skenování QR kódů a focení. Hovory využívají mikrofon a mohou procházet přes Linky. Návrhy při sdílení předávají systému údaje o kontaktech. Přes Bluetooth mohou kontakty zjistit, že jsi poblíž. Oprávnění spravuješ v zařízení.",
        ],
      },
      {
        title: "Jak smazat svá data",
        paragraphs: [
          "Nejdřív zajisti své peníze a zálohuj klíče. Nastavení → Odhlásit se vymaže místní data. Nesynchronizované změny můžeš ztratit. Při obnově se synchronizovaná data mohou vrátit.",
          "Relaye, platební služby a příjemci si mohou ponechat kopie. Poskytovatelé mohou působit mimo EHP a určovat si vlastní dobu uchovávání údajů.",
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
          "Angebote können auch Kontakte deiner Kontakte erreichen. Deine Kontakte sehen standardmäßig, welchen Mints du vertraust. Die Freigabe änderst du unter Einstellungen und Mints.",
          "Verschlüsselte Meldungen zeigen deinen heutigen und künftigen Kontakten, wer wen oder welches Angebot gemeldet hat. Weder die gemeldete Person noch das Linky-Team erhält die Meldung. Nachrichten und Dateien werden nicht mitgeschickt. Linky erreichst du über Feedback.",
        ],
      },
      {
        title: "Zahlungen",
        paragraphs: [
          "Unabhängige Cashu-Mints geben Ecash aus und lösen es ein. Mints und Lightning-Dienste sehen Beträge und Rechnungen. Linky kann Lightning-Anfragen weiterleiten und prüft Zahlungseingänge bei npub.cash.",
          "Der Dienst @linky.fit speichert Namen, öffentliche Schlüssel, gewählte Mints und Zahlungsanfragen. Er kann eingehendes Ecash bis zur Abholung halten. Bei Angeboten für Banküberweisungen teilst du Überweisungsdaten mit ausgewählten Personen.",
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
          "Die Kamera scannt QR-Codes und macht Fotos. Anrufe nutzen das Mikrofon und können über Linky laufen. Für Vorschläge beim Teilen erhält dein System Kontaktdaten. Über Bluetooth können Kontakte in der Nähe deine Anwesenheit erkennen. Berechtigungen verwaltest du auf deinem Gerät.",
        ],
      },
      {
        title: "So löschst du deine Daten",
        paragraphs: [
          "Sichere zuerst dein Guthaben und deine Schlüssel. Einstellungen → Abmelden löscht lokale Daten. Nicht synchronisierte Änderungen können verloren gehen. Synchronisierte Daten können bei einer Wiederherstellung zurückkehren.",
          "Relays, Zahlungsdienste und Empfänger können Kopien behalten. Anbieter können außerhalb des EWR tätig sein und eigene Speicherfristen festlegen.",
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
          "Inzeráty sa môžu dostať až ku kontaktom tvojich kontaktov. Tvoje kontakty predvolene vidia minty, ktorým dôveruješ. Zdieľanie upravíš v Nastaveniach a v časti Minty.",
          "Zo šifrovaného nahlásenia sa tvoje súčasné aj budúce kontakty dozvedia, kto nahlásil koho alebo ktorý inzerát. Nahlásená osoba ani tím Linky ho nedostanú. Správy ani súbory sa neprikladajú. Tímu Linky napíš cez Spätnú väzbu.",
        ],
      },
      {
        title: "Platby",
        paragraphs: [
          "Nezávislé Cashu minty vydávajú a vyplácajú elektronickú hotovosť. Minty a služby Lightning vidia sumy a faktúry. Linky môže preposielať požiadavky siete Lightning a kontroluje prichádzajúce platby na npub.cash.",
          "Služba @linky.fit eviduje mená, verejné kľúče, vybrané minty a platobné požiadavky. Prichádzajúcu elektronickú hotovosť môže držať do vyzdvihnutia. Pri ponukách bankových platieb zdieľaš údaje o prevode s vybranými ľuďmi.",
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
          "Fotoaparát slúži na skenovanie QR kódov a fotenie. Hovory využívajú mikrofón a môžu prechádzať cez Linky. Návrhy pri zdieľaní odovzdávajú systému údaje o kontaktoch. Cez Bluetooth môžu kontakty zistiť, že si nablízku. Povolenia spravuješ v zariadení.",
        ],
      },
      {
        title: "Ako zmazať svoje dáta",
        paragraphs: [
          "Najprv zaisti svoje peniaze a zálohuj kľúče. Nastavenia → Odhlásiť sa vymaže miestne údaje. Nesynchronizované zmeny môžeš stratiť. Pri obnove sa synchronizované údaje môžu vrátiť.",
          "Relaye, platobné služby a príjemcovia si môžu ponechať kópie. Poskytovatelia môžu pôsobiť mimo EHP a určovať si vlastnú dobu uchovávania údajov.",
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
