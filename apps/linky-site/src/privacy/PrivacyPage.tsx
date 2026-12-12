import { Stack, Text } from "@linky-fit/ui";
import { useEffect } from "react";
import { Heading, PageHeader, SiteLayout } from "../SiteLayout";
import { useSiteLocale, type SiteLocale } from "../sitePreferences";

const copy: Record<SiteLocale, string> = {
  cs: `Linky Ochrana soukromí|Ochrana soukromí|Ochrana soukromí|Jak smazat svá data
Linky je local-first aplikace pro kontakty, soukromé zprávy a bitcoinové platby. Veškerá data jsou přístupná pouze uživateli. Provozovatel aplikace nemá přístup ani ke zprávám, ani ke kontaktům, ani k informaci o množství tokenů.
Data jsou synchronizována přes Evolu a Nostr relays. Číst je však dokáže opět pouze uživatel. Aplikace využívá také Cashu minty třetích stran k emisi tokenů a nabízí volitelné push notifikace.
Soukromé klíče jsou plně pod kontrolou uživatele. Provozovatel aplikace nedokáže obnovovat uživatelské údaje, protože jimi nedisponuje.
Tento web na linky.fit může zpracovávat běžné technické logy hostingu a zabezpečení. Produktová aplikace na app.linky.fit může odesílat i síťové požadavky nutné pro funkčnost aplikace, včetně požadavků na relays, minty, LNURL služby a volitelnou Linky push službu.
Protože Linky využívá decentralizované a třetí stranou provozované systémy, nelze vždy zaručit úplné smazání dat, která už byla mimo tvé zařízení publikována nebo dále relayována.
---
Linky neprovozuje klasický serverový uživatelský účet, ve kterém by provozovatel přímo uchovával nebo mohl mazat tvé kontakty, soukromé zprávy nebo zůstatek peněženky. Většinu dat v Linky máš pod kontrolou ty sám ve svém zařízení a pod svou kryptografickou identitou.
Chceš-li smazat data Linky uložená v zařízení, použij v aplikaci možnosti pro odhlášení a vyčištění lokálních dat v Nastavení nebo v Pokročilých volbách, případně smaž data aplikace v zařízení a aplikaci odinstaluj.
Pokud máš zapnuté push notifikace, vypni je v aplikaci nebo v nastavení zařízení, aby se zastavilo budoucí doručování. Související metadata push odběru mohou na službě Linky push zůstat po omezenou technickou dobu a následně jsou odstraněna v rámci odhlášení nebo úklidových procesů.
Data, která jsi dříve publikoval do decentralizovaných Nostr relayů nebo odeslal službám třetích stran, například relayům, Cashu mintům nebo LNURL službám, nemusí být možné po opuštění tvého zařízení plně odstranit ani ze strany Linky, ani ze strany provozovatele Linky.
Linky nedokáže obnovit smazané klíče ani znovu sestavit smazaná lokální šifrovaná data.`,
  en: `Linky Privacy Policy|Privacy Policy|Privacy Policy|How to delete your data
Linky is a local-first application for contacts, private messages, and bitcoin payments. All data is accessible only to the user. The operator of the app has no access to messages, contacts, or information about the amount of tokens.
Data is synchronized through Evolu and Nostr relays. However, it can again be read only by the user. The app also uses third-party Cashu mints to issue tokens and offers optional push notifications.
Private keys remain fully under the user's control. The operator cannot recover user data because it does not possess it.
This website at linky.fit may process standard technical hosting and security logs. The product app at app.linky.fit may also send network requests necessary for the app to function, including requests to relays, mints, LNURL services, and the optional Linky push service.
Because Linky relies on decentralized systems and systems operated by third parties, it is not always possible to guarantee complete deletion of data that has already been published or further relayed outside your device.
---
Linky does not operate a traditional server-side user account that stores your contacts, private messages, or wallet balance in a way the operator can directly inspect or erase on your behalf. Most Linky data is controlled by you on your device and through your own cryptographic identity.
To delete Linky data stored on your device, use the in-app logout and local data reset options in Settings or Advanced, or remove the app data from your device and uninstall the app.
If you enabled push notifications, disable notifications in the app or on your device to stop future push delivery. Related push subscription metadata may remain on the Linky push service for a limited technical period and is then removed as part of unsubscribe or cleanup flows.
Data that you previously published to decentralized Nostr relays or sent to third-party services such as relays, Cashu mints, or LNURL services may not be fully deletable by Linky or by the Linky operator once it has left your device.
Linky cannot recover deleted keys or reconstruct deleted local encrypted data.`,
  de: `Linky Datenschutz|Datenschutz|Datenschutzerklärung|So löschst du deine Daten
Linky ist eine Local-First-Anwendung für Kontakte, private Nachrichten und Bitcoin-Zahlungen. Alle Daten sind nur für den Nutzer zugänglich. Der Betreiber der App hat keinen Zugriff auf Nachrichten, Kontakte oder Informationen über die Token-Beträge.
Die Daten werden über Evolu und Nostr-Relays synchronisiert, können jedoch weiterhin nur vom Nutzer gelesen werden. Die App verwendet außerdem Cashu-Mints von Drittanbietern zur Ausgabe von Token und bietet optionale Push-Benachrichtigungen.
Private Schlüssel bleiben vollständig unter der Kontrolle des Nutzers. Der Betreiber kann Nutzerdaten nicht wiederherstellen, da er nicht über sie verfügt.
Diese Website unter linky.fit kann übliche technische Hosting- und Sicherheitsprotokolle verarbeiten. Die Produkt-App unter app.linky.fit kann außerdem für ihre Funktion notwendige Netzwerkanfragen senden, darunter Anfragen an Relays, Mints, LNURL-Dienste und den optionalen Linky-Push-Dienst.
Da Linky auf dezentralen und von Drittanbietern betriebenen Systemen beruht, kann die vollständige Löschung bereits veröffentlichter oder außerhalb deines Geräts weitergeleiteter Daten nicht immer garantiert werden.
---
Linky betreibt kein herkömmliches serverseitiges Benutzerkonto, in dem der Betreiber deine Kontakte, privaten Nachrichten oder dein Wallet-Guthaben direkt einsehen oder für dich löschen könnte. Die meisten Linky-Daten kontrollierst du selbst auf deinem Gerät und über deine kryptografische Identität.
Um auf deinem Gerät gespeicherte Linky-Daten zu löschen, nutze in der App die Optionen zum Abmelden und Zurücksetzen lokaler Daten unter Einstellungen oder Erweitert. Alternativ kannst du die App-Daten auf deinem Gerät löschen und die App deinstallieren.
Wenn du Push-Benachrichtigungen aktiviert hast, deaktiviere sie in der App oder auf deinem Gerät. Zugehörige Metadaten des Push-Abonnements können für einen begrenzten technischen Zeitraum auf dem Linky-Push-Dienst verbleiben und werden danach beim Abmelden oder bei Bereinigungen entfernt.
Daten, die du zuvor auf dezentralen Nostr-Relays veröffentlicht oder an Drittanbieter wie Relays, Cashu-Mints oder LNURL-Dienste gesendet hast, können von Linky oder dem Linky-Betreiber möglicherweise nicht vollständig gelöscht werden, nachdem sie dein Gerät verlassen haben.
Linky kann gelöschte Schlüssel nicht wiederherstellen und gelöschte lokale verschlüsselte Daten nicht rekonstruieren.`,
  sk: `Linky Ochrana súkromia|Ochrana súkromia|Ochrana súkromia|Ako zmazať svoje dáta
Linky je local-first aplikácia na kontakty, súkromné správy a bitcoinové platby. Všetky dáta sú prístupné iba používateľovi. Prevádzkovateľ aplikácie nemá prístup ani k správam, ani ku kontaktom, ani k informácii o množstve tokenov.
Dáta sú synchronizované cez Evolu a Nostr relays. Čítať ich však dokáže opäť iba používateľ. Aplikácia využíva aj Cashu minty tretích strán na emisiu tokenov a ponúka voliteľné push notifikácie.
Súkromné kľúče sú plne pod kontrolou používateľa. Prevádzkovateľ aplikácie nedokáže obnovovať používateľské údaje, pretože nimi nedisponuje.
Tento web na linky.fit môže spracúvať bežné technické logy hostingu a zabezpečenia. Produktová aplikácia na app.linky.fit môže odosielať aj sieťové požiadavky nevyhnutné na fungovanie aplikácie vrátane požiadaviek na relays, minty, LNURL služby a voliteľnú Linky push službu.
Keďže Linky využíva decentralizované systémy a systémy prevádzkované tretími stranami, nie je vždy možné zaručiť úplné zmazanie dát, ktoré už boli mimo tvojho zariadenia zverejnené alebo ďalej relayované.
---
Linky neprevádzkuje klasický serverový používateľský účet, v ktorom by prevádzkovateľ priamo uchovával alebo mohol mazať tvoje kontakty, súkromné správy alebo zostatok peňaženky. Väčšinu dát v Linky máš pod kontrolou ty sám vo svojom zariadení a pod svojou kryptografickou identitou.
Ak chceš zmazať dáta Linky uložené v zariadení, použi v aplikácii možnosti na odhlásenie a vyčistenie lokálnych dát v Nastaveniach alebo v Pokročilých voľbách, prípadne zmaž dáta aplikácie v zariadení a aplikáciu odinštaluj.
Ak máš zapnuté push notifikácie, vypni ich v aplikácii alebo v nastaveniach zariadenia, aby sa zastavilo budúce doručovanie. Súvisiace metadáta push odberu môžu na službe Linky push zostať obmedzený technický čas a následne sú odstránené v rámci odhlášenia alebo upratovacích procesov.
Dáta, ktoré si predtým zverejnil do decentralizovaných Nostr relayov alebo odoslal službám tretích strán, napríklad relayom, Cashu mintom alebo LNURL službám, nemusí byť možné po opustení tvojho zariadenia úplne odstrániť ani zo strany Linky, ani zo strany prevádzkovateľa Linky.
Linky nedokáže obnoviť zmazané kľúče ani znova zostaviť zmazané lokálne šifrované dáta.`,
};

const paras = (s: string) =>
  s.split("\n").map((p) => (
    <Text key={p} variant="body">
      {p}
    </Text>
  ));

export default function PrivacyPage() {
  const [locale, setLocale] = useSiteLocale();
  const [head = "", ...rest] = copy[locale].split("\n");
  const [docTitle = "", eyebrow = "", title = "", deleteTitle = ""] =
    head.split("|");
  const [body = "", deleteBody = ""] = rest.join("\n").split("\n---\n");
  useEffect(() => {
    document.title = docTitle;
  }, [docTitle]);

  return (
    <SiteLayout locale={locale} onLocaleChange={setLocale} content>
      <PageHeader eyebrow={eyebrow} title={title} />
      {paras(body)}
      <Stack id="how-to-delete-your-data" gap="$xxl" paddingTop="$lg">
        <Heading level={2} variant="heading">
          {deleteTitle}
        </Heading>
        {paras(deleteBody)}
      </Stack>
    </SiteLayout>
  );
}
