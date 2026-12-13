import { Stack, Text } from "@linky-fit/ui";
import { useEffect } from "react";
import { SiteLayout } from "../SiteLayout";
import type { SiteLocale } from "../sitePreferences";
import { useSiteLocale } from "../useSiteLocale";

interface PrivacyCopy {
  documentTitle: string;
  eyebrow: string;
  title: string;
  paragraphs: readonly string[];
  deleteTitle: string;
  deleteParagraphs: readonly string[];
}

const copy: Record<SiteLocale, PrivacyCopy> = {
  cs: {
    documentTitle: "Linky Ochrana soukromí",
    eyebrow: "Ochrana soukromí",
    title: "Ochrana soukromí",
    paragraphs: [
      "Linky ukládá kontakty, konverzace a data peněženky ve tvém zařízení. Mezi zařízeními je synchronizuje v šifrované podobě přes Evolu relaye. Mobilní aplikace ukládá klíče identity do zabezpečeného úložiště systému, webová do úložiště prohlížeče. Ztracený obnovovací seed ti Linky nedokáže vrátit.",
      "Tvůj profil na Nostru je veřejný. Kdokoli si může zkopírovat tvé jméno, obrázek, veřejný klíč i zveřejněnou lightningovou adresu. Nostr relaye doručují šifrované soukromé zprávy a vidí veřejný klíč příjemce. Účastníci si zprávy mohou přečíst a uložit. Soukromé soubory Linky před nahráním na souborový server Blossom zašifruje.",
      "Při platbách komunikuje peněženka přímo s Cashu minty. Podle typu platby mohou minty, npub.cash a služby LNURL získat částky, faktury nebo platební adresy. Provozovatel on-chain převodů dostává údaje o převodu včetně bitcoinových adres. Bitcoinové transakce jsou veřejné.",
      "Když zapneš notifikace, push služba Linky si kvůli doručování uloží tvůj veřejný klíč, identifikátor instalace a push token nebo údaje o webovém odběru. Může dostávat i časy připomínek pravidelných plateb. Na doručení se mohou podílet Expo, Apple, Google nebo push služba prohlížeče. Zařízení může zobrazit dešifrované zprávy na zamčené obrazovce.",
      "Fotoaparát slouží ke skenování QR kódů a focení. Ke sdílení můžeš vybrat i fotky nebo soubory. Při vyhledávání přes Bluetooth mohou lidé poblíž zjistit tvůj veřejný klíč. Volitelné vysílání majáku umožňuje vzájemným kontaktům poznat, že jsou poblíž, a sdílet zájem o nákup nebo prodej.",
      "Web, aplikace a služby, ke kterým se připojují, mohou kvůli provozu a zabezpečení zpracovávat IP adresy a záznamy požadavků. O době uchování záznamů rozhoduje každá služba zvlášť.",
    ],
    deleteTitle: "Jak smazat svá data",
    deleteParagraphs: [
      "Před odhlášením si zálohuj obnovovací seed a soukromý klíč případné vlastní identity. Počkej na dokončení plateb a zkontroluj synchronizaci Evolu. O nesynchronizovaná data nebo prostředky můžeš přijít.",
      "Pro zrušení odběru před odhlášením vypni Notifikace v Nastavení. Webový odběr může přetrvat i po odhlášení. Pokud služba není dostupná, registrace může zůstat aktivní.",
      "Zvol Nastavení → Zabezpečení → Odhlásit se, potvrď zálohu a nech Linky restartovat, aby se smazala místní data a klíče. Postup zopakuj na každém zařízení. Po samotné odinstalaci mohou v Klíčence iOS zůstat klíče.",
      "Odhlášení nesmaže kopie u příjemců, na relayích ani u dalších služeb a neodstraní záznamy z blockchainu. S dotazy k soukromí nebo žádostmi o smazání se obrať na tým Linky přes Nastavení → Zpětná vazba nebo přímo na příslušnou službu.",
    ],
  },
  en: {
    documentTitle: "Linky Privacy Policy",
    eyebrow: "Privacy Policy",
    title: "Privacy Policy",
    paragraphs: [
      "Linky stores contacts, conversations and wallet data on your device. It uses encrypted sync through Evolu relays so you can access your data on other devices. The mobile app uses the system’s secure storage for identity keys. The web app uses browser storage. Linky cannot recover your recovery seed for you.",
      "Your Nostr profile is public. Anyone can copy your name, picture, public key and any Lightning address you publish. Nostr relays deliver encrypted private messages and can see the recipient’s public key. Participants can read and save messages. Linky encrypts private files before uploading them to a Blossom file server.",
      "For payments, your wallet communicates directly with Cashu mints. Depending on the payment, mints, npub.cash and LNURL services may receive amounts, invoices or payment addresses. The on-chain operator receives transfer details, including bitcoin addresses. Bitcoin transactions are public.",
      "If you enable notifications, Linky’s push service stores your public key, installation ID and push token or web subscription to route notifications. It can also receive recurring payment reminder times. Delivery may involve Expo, Apple, Google or your browser’s push service. Your device can show decrypted messages on the lock screen.",
      "Linky uses the camera to scan QR codes and take photos. You can also choose photos or files to share. Bluetooth discovery can reveal your public key to people nearby. The optional beacon lets mutual contacts detect each other nearby and share trading preferences.",
      "The website, app and services they connect to may process IP addresses and request logs for operation and security. Each service controls how long it keeps its records.",
    ],
    deleteTitle: "How to delete your data",
    deleteParagraphs: [
      "Before logging out, back up your recovery seed and any custom identity key. Let payments finish and check that Evolu has synced. You could lose unsynced data or funds.",
      "To unsubscribe from push, turn off Settings → Notifications before logging out. A web subscription can survive logout. If the service is unreachable, the registration may remain.",
      "Choose Settings → Security → Log out, confirm the backup and let Linky restart to clear local data and keys. Repeat on each device. Uninstalling alone can leave keys in the iOS Keychain.",
      "Logging out does not erase copies held by recipients, relays or other services, or records on the blockchain. For privacy or deletion requests, contact the Linky team through Settings → Feedback or the relevant service directly.",
    ],
  },
  de: {
    documentTitle: "Linky Datenschutz",
    eyebrow: "Datenschutz",
    title: "Datenschutzerklärung",
    paragraphs: [
      "Linky speichert Kontakte, Unterhaltungen und Wallet-Daten auf deinem Gerät. Über Evolu-Relays werden die Daten verschlüsselt zwischen deinen Geräten synchronisiert. Die mobile App nutzt für Identitätsschlüssel den sicheren Speicher des Betriebssystems, die Web-App den Browserspeicher. Linky kann einen verlorenen Wiederherstellungs-Seed nicht ersetzen.",
      "Dein Nostr-Profil ist öffentlich. Jeder kann deinen Namen, dein Bild, deinen öffentlichen Schlüssel und deine veröffentlichte Lightning-Adresse kopieren. Nostr-Relays stellen private Nachrichten verschlüsselt zu und sehen den öffentlichen Schlüssel des Empfängers. Die Beteiligten können Nachrichten lesen und speichern. Linky verschlüsselt private Dateien vor dem Hochladen auf einen Blossom-Dateiserver.",
      "Bei Zahlungen kommuniziert dein Wallet direkt mit Cashu-Mints. Je nach Zahlung können Mints, npub.cash und LNURL-Dienste Beträge, Rechnungen oder Zahlungsadressen erhalten. Der Betreiber des On-Chain-Dienstes erhält die Überweisungsdaten einschließlich der Bitcoin-Adressen. Bitcoin-Transaktionen sind öffentlich.",
      "Wenn du Benachrichtigungen aktivierst, speichert der Push-Dienst von Linky für die Zustellung deinen öffentlichen Schlüssel, eine Installations-ID und das Push-Token oder Web-Abo. Er kann auch die Erinnerungszeiten für wiederkehrende Zahlungen erhalten. An der Zustellung können Expo, Apple, Google oder der Push-Dienst deines Browsers beteiligt sein. Dein Gerät kann entschlüsselte Nachrichten auf dem Sperrbildschirm anzeigen.",
      "Linky nutzt die Kamera für QR-Codes und Fotos. Du kannst auch Fotos oder Dateien zum Teilen auswählen. Bei der Bluetooth-Suche können Personen in der Nähe deinen öffentlichen Schlüssel sehen. Mit dem optionalen Beacon können gegenseitige Kontakte einander in der Nähe erkennen und Kauf- oder Verkaufsinteresse signalisieren.",
      "Die Website, die App und die angebundenen Dienste können für Betrieb und Sicherheit IP-Adressen und Anfrageprotokolle verarbeiten. Jeder Dienst bestimmt selbst, wie lange er seine Aufzeichnungen aufbewahrt.",
    ],
    deleteTitle: "So löschst du deine Daten",
    deleteParagraphs: [
      "Sichere vor dem Abmelden deinen Wiederherstellungs-Seed und den privaten Schlüssel einer eventuell verwendeten eigenen Identität. Warte, bis Zahlungen abgeschlossen sind, und prüfe die Evolu-Synchronisierung. Nicht synchronisierte Daten oder Guthaben können verloren gehen.",
      "Um das Push-Abo zu beenden, deaktiviere vor dem Abmelden unter Einstellungen die Benachrichtigungen. Ein Web-Abo kann nach dem Abmelden bestehen bleiben. Ist der Dienst nicht erreichbar, kann die Registrierung erhalten bleiben.",
      "Wähle Einstellungen → Sicherheit → Abmelden, bestätige die Sicherung und lass Linky neu starten, um lokale Daten und Schlüssel zu löschen. Wiederhole das auf jedem Gerät. Nach einer bloßen Deinstallation können Schlüssel im iOS-Schlüsselbund verbleiben.",
      "Die Abmeldung löscht weder Kopien bei Empfängern, Relays oder anderen Diensten noch Einträge in der Blockchain. Bei Datenschutzfragen oder Löschanfragen erreichst du das Linky-Team über Einstellungen → Feedback. Du kannst dich auch direkt an den jeweiligen Dienst wenden.",
    ],
  },
  sk: {
    documentTitle: "Linky Ochrana súkromia",
    eyebrow: "Ochrana súkromia",
    title: "Ochrana súkromia",
    paragraphs: [
      "Linky ukladá kontakty, konverzácie a dáta peňaženky v tvojom zariadení. Medzi zariadeniami ich synchronizuje v šifrovanej podobe cez Evolu relaye. Mobilná aplikácia ukladá kľúče identity do zabezpečeného úložiska systému, webová do úložiska prehliadača. Stratený obnovovací seed ti Linky nedokáže vrátiť.",
      "Tvoj profil na Nostre je verejný. Ktokoľvek si môže skopírovať tvoje meno, obrázok, verejný kľúč aj zverejnenú lightningovú adresu. Nostr relaye doručujú šifrované súkromné správy a vidia verejný kľúč príjemcu. Účastníci si správy môžu prečítať a uložiť. Súkromné súbory Linky pred nahraním na súborový server Blossom zašifruje.",
      "Pri platbách komunikuje peňaženka priamo s Cashu mintmi. Podľa typu platby môžu minty, npub.cash a služby LNURL získať sumy, faktúry alebo platobné adresy. Prevádzkovateľ on-chain prevodov dostáva údaje o prevode vrátane bitcoinových adries. Bitcoinové transakcie sú verejné.",
      "Keď zapneš notifikácie, push služba Linky si kvôli doručovaniu uloží tvoj verejný kľúč, identifikátor inštalácie a push token alebo údaje o webovom odbere. Môže dostávať aj časy pripomienok pravidelných platieb. Na doručení sa môžu podieľať Expo, Apple, Google alebo push služba prehliadača. Zariadenie môže zobraziť dešifrované správy na zamknutej obrazovke.",
      "Fotoaparát slúži na skenovanie QR kódov a fotenie. Na zdieľanie môžeš vybrať aj fotky alebo súbory. Pri vyhľadávaní cez Bluetooth môžu ľudia v okolí zistiť tvoj verejný kľúč. Voliteľné vysielanie majáka umožňuje vzájomným kontaktom zistiť, že sú blízko, a zdieľať záujem o nákup alebo predaj.",
      "Web, aplikácia a služby, ku ktorým sa pripájajú, môžu v záujme prevádzky a zabezpečenia spracúvať IP adresy a záznamy požiadaviek. O dĺžke uchovávania záznamov rozhoduje každá služba samostatne.",
    ],
    deleteTitle: "Ako zmazať svoje dáta",
    deleteParagraphs: [
      "Pred odhlásením si zálohuj obnovovací seed a súkromný kľúč prípadnej vlastnej identity. Počkaj na dokončenie platieb a skontroluj synchronizáciu Evolu. O nesynchronizované dáta alebo prostriedky môžeš prísť.",
      "Ak chceš zrušiť odber, pred odhlásením vypni Notifikácie v Nastaveniach. Webový odber môže pretrvať aj po odhlásení. Ak služba nie je dostupná, registrácia môže zostať aktívna.",
      "Vyber Nastavenia → Zabezpečenie → Odhlásiť sa, potvrď zálohu a nechaj Linky reštartovať, aby sa vymazali miestne dáta a kľúče. Postup zopakuj na každom zariadení. Po samotnom odinštalovaní môžu v Kľúčenke iOS zostať kľúče.",
      "Odhlásenie nevymaže kópie u príjemcov, na relayoch ani u ďalších služieb a neodstráni záznamy z blockchainu. S otázkami o súkromí alebo žiadosťami o vymazanie sa obráť na tím Linky cez Nastavenia → Spätná väzba alebo priamo na príslušnú službu.",
    ],
  },
};

function PrivacyPage() {
  const [locale, setLocale] = useSiteLocale();
  const activeCopy = copy[locale];

  useEffect(() => {
    document.title = activeCopy.documentTitle;
  }, [activeCopy.documentTitle]);

  return (
    <SiteLayout locale={locale} onLocaleChange={setLocale}>
      <Stack
        width="100%"
        maxWidth="$contentWidth"
        alignSelf="center"
        gap="$xxl"
        paddingVertical="$xxl"
      >
        <Stack gap="$sm">
          <Text eyebrow>{activeCopy.eyebrow}</Text>
          <Text
            variant="display"
            color="$colorStrong"
            role="heading"
            aria-level={1}
          >
            {activeCopy.title}
          </Text>
        </Stack>
        {activeCopy.paragraphs.map((paragraph) => (
          <Text key={paragraph} variant="body">
            {paragraph}
          </Text>
        ))}
        <Stack id="how-to-delete-your-data" gap="$xxl" paddingTop="$lg">
          <Text
            variant="heading"
            color="$colorStrong"
            role="heading"
            aria-level={2}
          >
            {activeCopy.deleteTitle}
          </Text>
          {activeCopy.deleteParagraphs.map((paragraph) => (
            <Text key={paragraph} variant="body">
              {paragraph}
            </Text>
          ))}
        </Stack>
      </Stack>
    </SiteLayout>
  );
}

export default PrivacyPage;
