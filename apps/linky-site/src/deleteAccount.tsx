import { Button, Disclosure, Stack, Text } from "@linky-fit/ui";
import { linkyWebAppUrl } from "./linkyWebApp";
import { renderSitePage } from "./renderSitePage";
import { SiteLayout } from "./SiteLayout";
import { useSiteLocale } from "./useSiteLocale";

const copy = {
  en: [
    "Delete your Linky account",
    "In Linky, go to Settings → Security → Delete account. Or use your recovery seed here in your browser. It stays on this device.",
    "Deletion is permanent. Settle payments and empty every mint first. Your @linky.fit addresses stop accepting new payments. Your name can’t be reused.",
    "Continue in browser",
    "Before you delete",
    "Sync and close Linky on other devices. Stop using your Lightning address. Keep your seed for Fazole. Deletion moves no funds. Logging out only clears this device.\n\nCheck the account on app.linky.fit. If another account is open, use a separate browser profile. Never share your seed.\n\nOnce you confirm, this seed won’t open Linky again. Keep Linky open until it signs out. Retry if interrupted. Linky clears this device, removes push registrations and syncs deletion of contacts, messages and settings to updated devices on the same Evolu relays.",
    "What stays",
    "Linky asks Nostr relays to remove your public profile, listings (including those you passed on) and cash preference. Offline relays may miss the request and older apps may publish them again.\n\nFazole support chats and shared wallet and transaction records remain. Linky removes your registered name and mint choice. It keeps hashes to prevent reuse and records for payment verification and late claims. Addresses elsewhere are unaffected.\n\nRelays may purge encrypted history later, with no guaranteed deadline. Older or offline devices, Nostr relays, recipients, mints and other services may keep copies, including public profiles and files.",
  ],
  cs: [
    "Smazání účtu Linky",
    "V Linky otevřete Nastavení → Zabezpečení → Smazat účet. Nebo v prohlížeči použijte seed. Zůstane na tomto zařízení.",
    "Smazání je nevratné. Nejdřív dokončete platby a vyberte peníze ze všech mincoven. Vaše adresy @linky.fit přestanou přijímat nové platby. Jméno už nepůjde znovu použít.",
    "Pokračovat v prohlížeči",
    "Před smazáním",
    "Synchronizujte a zavřete Linky na ostatních zařízeních. Přestaňte používat lightningovou adresu. Seed si nechte pro Fazole. Smazání peníze nepřesouvá. Odhlášení vymaže jen toto zařízení.\n\nNa app.linky.fit ověřte účet. Pokud je otevřený jiný, použijte samostatný profil prohlížeče. Seed nikomu neposílejte.\n\nPo potvrzení už tímto seedem Linky neotevřete. Nechte Linky otevřené do odhlášení. Po přerušení akci opakujte. Linky vymaže zařízení, odhlásí oznámení a synchronizuje smazání kontaktů, zpráv a nastavení s aktuálními aplikacemi na stejných serverech Evolu.",
    "Co zůstane",
    "Linky požádá servery Nostr o smazání veřejného profilu, inzerátů (včetně těch předaných dál) a předvolby hotovosti. Nedostupné servery nemusí žádost dostat a starší aplikace mohou údaje znovu zveřejnit.\n\nChat s podporou Fazole a sdílené záznamy peněženky a transakcí zůstanou. Linky smaže registrované jméno a volbu mincovny. Uchová otisky proti opětovnému použití a záznamy pro ověření a vyzvednutí pozdních plateb. Adres u jiných služeb se smazání netýká.\n\nServery mohou šifrovanou historii smazat později, bez zaručeného termínu. Starší či odpojená zařízení, Nostr, příjemci, mincovny a další služby mohou uchovat kopie včetně veřejných profilů a souborů.",
  ],
  de: [
    "Linky-Konto löschen",
    "Öffne in Linky Einstellungen → Sicherheit → Konto löschen. Oder nutze deinen Seed im Browser. Er bleibt auf diesem Gerät.",
    "Die Löschung ist endgültig. Schließe zuerst Zahlungen ab und leere alle Mints. Deine @linky.fit-Adressen nehmen keine neuen Zahlungen mehr an. Der Name bleibt gesperrt.",
    "Im Browser fortfahren",
    "Vor dem Löschen",
    "Synchronisiere und schließe Linky auf anderen Geräten. Nutze deine Lightning-Adresse nicht mehr. Behalte den Seed für Fazole. Löschen bewegt kein Geld. Abmelden löscht nur lokale Daten.\n\nPrüfe das Konto auf app.linky.fit. Ist ein anderes Konto geöffnet, nutze ein separates Browserprofil. Teile deinen Seed mit niemandem.\n\nNach der Bestätigung öffnet dieser Seed Linky nicht mehr. Lass Linky bis zur Abmeldung geöffnet. Versuche es nach einer Unterbrechung erneut. Linky löscht die Gerätedaten und Push-Registrierungen und synchronisiert die Löschung von Kontakten, Nachrichten und Einstellungen mit aktuellen Apps auf denselben Evolu-Relays.",
    "Was bleibt",
    "Linky bittet Nostr-Relays, dein öffentliches Profil, deine Anzeigen (auch weitergegebene) und deine Bargeldpräferenz zu löschen. Offline-Relays erhalten die Anfrage möglicherweise nicht und ältere Apps können die Daten erneut veröffentlichen.\n\nFazole-Supportchats und gemeinsame Wallet- und Transaktionsdaten bleiben. Linky löscht den registrierten Namen und die Mint-Auswahl. Hashwerte gegen Wiederverwendung und Daten zur Prüfung und Abholung verspäteter Zahlungen bleiben. Adressen anderer Anbieter bleiben unberührt.\n\nRelays löschen den verschlüsselten Verlauf möglicherweise später, ohne garantierte Frist. Alte oder getrennte Geräte, Nostr-Relays, Empfänger, Mints und andere Dienste können Kopien einschließlich öffentlicher Profile und Dateien behalten.",
  ],
  sk: [
    "Odstránenie účtu Linky",
    "V Linky otvorte Nastavenia → Zabezpečenie → Odstrániť účet. Alebo použite seed v prehliadači. Zostane na tomto zariadení.",
    "Odstránenie je nevratné. Najprv dokončite platby a vyberte peniaze zo všetkých mincovní. Vaše adresy @linky.fit prestanú prijímať nové platby. Meno už nebude možné znova použiť.",
    "Pokračovať v prehliadači",
    "Pred odstránením",
    "Synchronizujte a zavrite Linky na ostatných zariadeniach. Prestaňte používať lightningovú adresu. Seed si nechajte pre Fazole. Odstránenie peniaze nepresúva. Odhlásenie vymaže iba toto zariadenie.\n\nNa app.linky.fit overte účet. Ak je otvorený iný, použite samostatný profil prehliadača. Seed nikomu neposielajte.\n\nPo potvrdení už týmto seedom Linky neotvoríte. Nechajte Linky otvorené do odhlásenia. Po prerušení akciu zopakujte. Linky vymaže zariadenie, odhlási upozornenia a synchronizuje odstránenie kontaktov, správ a nastavení s aktuálnymi aplikáciami na rovnakých serveroch Evolu.",
    "Čo zostane",
    "Linky požiada servery Nostr o odstránenie verejného profilu, inzerátov (vrátane tých odovzdaných ďalej) a predvoľby hotovosti. Nedostupné servery nemusia žiadosť dostať a staršie aplikácie môžu údaje znova zverejniť.\n\nChat s podporou Fazole a zdieľané záznamy peňaženky a transakcií zostanú. Linky odstráni registrované meno a voľbu mincovne. Uchová odtlačky proti opätovnému použitiu a záznamy na overenie a vyzdvihnutie oneskorených platieb. Adries u iných služieb sa odstránenie netýka.\n\nServery môžu šifrovanú históriu odstrániť neskôr, bez zaručeného termínu. Staršie či odpojené zariadenia, Nostr, príjemcovia, mincovne a ďalšie služby môžu uchovať kópie vrátane verejných profilov a súborov.",
  ],
} as const;

export function DeleteAccount() {
  const [locale, setLocale] = useSiteLocale();
  const [title, lead, warning, action, intro, procedure, retention, records] =
    copy[locale];
  return (
    <SiteLayout locale={locale} onLocaleChange={setLocale}>
      <Stack
        maxWidth="$contentWidth"
        alignSelf="center"
        gap="$xl"
        paddingVertical="$xxl"
      >
        <Text variant="display" role="heading" aria-level={1}>
          {title}
        </Text>
        <Text>{lead}</Text>
        <Text>{warning}</Text>
        <Button
          render={<a href={`${linkyWebAppUrl}/restore?delete-account`} />}
          role="link"
          variant="accent"
        >
          {action}
        </Button>
        <Stack gap="$xs">
          <Disclosure title={intro}>
            <Text>{procedure}</Text>
          </Disclosure>
          <Disclosure title={retention}>
            <Text>{records}</Text>
          </Disclosure>
        </Stack>
      </Stack>
    </SiteLayout>
  );
}
renderSitePage(<DeleteAccount />);
