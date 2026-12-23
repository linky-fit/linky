import { renderSitePage } from "../renderSitePage";
import { PolicyPage } from "./PolicyPage";

const copy = {
  en: {
    title: "Terms of Service",
    sections: [
      {
        title: "Protect your keys",
        paragraphs: [
          "You control the keys to your decentralised wallet. Back up your recovery seed and any separate identity key. Linky cannot recover them. Losing them can cost you messages and money.",
        ],
      },
      {
        title: "Before you pay",
        paragraphs: [
          "You choose your Cashu mints. These independent services hold the bitcoin behind your ecash. They can fail or refuse to pay. Linky normally holds no funds, but its Lightning address service can temporarily hold incoming ecash.",
          "Deleting your account permanently stops new payments to your name and npub at @linky.fit. The name cannot be registered again. Settle payments first. Addresses at other services are unaffected.",
          "Check the recipient, amount, fees and automatic payments. Payments can be irreversible. Anyone with a transferable token can spend it.",
        ],
      },
      {
        title: "What you share",
        paragraphs: [
          "You’re responsible for what you share. Respect others’ rights and privacy. Linky bans scams, spam, harassment, hate, threats, violence, explicit sexual content, child abuse or exploitation and illegal activity.",
          "You can block people and hide listings. Reports warn your contacts. They don’t alert Linky. Send complaints to the contact below.",
          "Independent relays and mints set their own rules. Linky can’t erase copies they or recipients keep. Your statutory rights still apply.",
        ],
      },
    ],
  },
  cs: {
    title: "Podmínky použití",
    sections: [
      {
        title: "Chraň své klíče",
        paragraphs: [
          "Klíče k decentralizované peněžence ovládáš ty. Zálohuj si obnovovací seed a případný samostatný klíč identity. Linky je nedokáže obnovit. Při ztrátě můžeš přijít o zprávy i peníze.",
        ],
      },
      {
        title: "Než zaplatíš",
        paragraphs: [
          "Vybíráš si, kterým nezávislým Cashu mintům důvěřuješ. Drží bitcoin, který kryje tvůj ecash. Mohou selhat nebo odmítnout výplatu. Linky běžně nedrží tvé peníze, ale služba Lightning adres může dočasně držet příchozí ecash.",
          "Smazáním účtu trvale zastavíš nové platby na své jméno i npub u @linky.fit. Jméno už nepůjde zaregistrovat. Nejdřív dokonči platby. Adres u jiných služeb se smazání netýká.",
          "Zkontroluj příjemce, částku, poplatky a automatické platby. Platby mohou být nevratné. Přenosný token může utratit každý, kdo ho má.",
        ],
      },
      {
        title: "Co sdílíš",
        paragraphs: [
          "Odpovídáš za to, co sdílíš. Respektuj práva a soukromí ostatních. Linky zakazuje podvody, spam, obtěžování, nenávistné projevy, výhrůžky, násilí, sexuálně explicitní obsah, zneužívání či vykořisťování dětí a nezákonné jednání.",
          "Můžeš blokovat lidi a skrývat nabídky. Nahlášení varuje tvé kontakty. Tým Linky nahlášení nedostane. Stížnosti posílej týmu Linky na kontakt níže.",
          "Nezávislé relaye a minty mají vlastní pravidla. Linky nemůže smazat kopie, které si ponechají tyto služby nebo příjemci. Tvá zákonná práva zůstávají zachována.",
        ],
      },
    ],
  },
  de: {
    title: "Nutzungs\u00adbedingungen",
    sections: [
      {
        title: "Schütze deine Schlüssel",
        paragraphs: [
          "Du kontrollierst die Schlüssel deiner dezentralen Wallet. Sichere deinen Wiederherstellungsseed und jeden separaten Identitätsschlüssel. Linky kann sie nicht wiederherstellen. Gehen sie verloren, kannst du Nachrichten und Geld verlieren.",
        ],
      },
      {
        title: "Vor der Zahlung",
        paragraphs: [
          "Du entscheidest, welchen unabhängigen Cashu-Mints du vertraust. Sie halten die Bitcoin, die dein Ecash decken, und können ausfallen oder die Auszahlung verweigern. Linky verwahrt normalerweise kein Geld für dich. Der Dienst für Lightning-Adressen kann eingehendes Ecash vorübergehend halten.",
          "Nach der Kontolöschung nehmen dein Name und dein npub bei @linky.fit dauerhaft keine neuen Zahlungen mehr an. Der Name bleibt gesperrt. Schließe zuerst Zahlungen ab. Adressen anderer Anbieter bleiben unberührt.",
          "Prüfe Empfänger, Betrag, Gebühren und automatische Zahlungen. Zahlungen können endgültig sein. Wer einen übertragbaren Token hat, kann ihn ausgeben.",
        ],
      },
      {
        title: "Was du teilst",
        paragraphs: [
          "Du bist für deine Inhalte verantwortlich. Achte die Rechte und Privatsphäre anderer. Linky verbietet Betrug, Spam, Belästigung, Hassrede, Drohungen, Gewalt, sexuell explizite Inhalte, Missbrauch oder Ausbeutung von Kindern und rechtswidriges Verhalten.",
          "Du kannst Personen blockieren und Angebote ausblenden. Meldungen warnen deine Kontakte. Das Linky-Team erhält sie nicht. Sende Beschwerden direkt an Linky über den Kontakt unten.",
          "Unabhängige Relays und Mints haben eigene Regeln. Linky kann Kopien bei diesen Diensten oder bei Empfängern nicht löschen. Deine gesetzlichen Rechte bleiben bestehen.",
        ],
      },
    ],
  },
  sk: {
    title: "Podmienky používania",
    sections: [
      {
        title: "Chráň svoje kľúče",
        paragraphs: [
          "Kľúče k decentralizovanej peňaženke ovládaš ty. Zálohuj si obnovovací seed a prípadný samostatný kľúč identity. Linky ich nedokáže obnoviť. Pri strate môžeš prísť o správy aj peniaze.",
        ],
      },
      {
        title: "Pred platbou",
        paragraphs: [
          "Vyberáš si, ktorým nezávislým Cashu mintom dôveruješ. Držia bitcoin, ktorý kryje tvoj ecash. Môžu zlyhať alebo odmietnuť výplatu. Linky bežne nedrží tvoje peniaze, ale služba Lightning adries môže dočasne držať prichádzajúci ecash.",
          "Odstránením účtu natrvalo zastavíš nové platby na svoje meno aj npub u @linky.fit. Meno už nebude možné zaregistrovať. Najprv dokonči platby. Adries u iných služieb sa odstránenie netýka.",
          "Skontroluj príjemcu, sumu, poplatky a automatické platby. Platby môžu byť nevratné. Prenosný token môže minúť každý, kto ho má.",
        ],
      },
      {
        title: "Čo zdieľaš",
        paragraphs: [
          "Zodpovedáš za to, čo zdieľaš. Rešpektuj práva a súkromie ostatných. Linky zakazuje podvody, spam, obťažovanie, nenávistné prejavy, vyhrážky, násilie, sexuálne explicitný obsah, zneužívanie či vykorisťovanie detí a nezákonné konanie.",
          "Môžeš blokovať ľudí a skrývať ponuky. Nahlásenie varuje tvoje kontakty. Tím Linky nahlásenie nedostane. Sťažnosti posielaj tímu Linky na kontakt nižšie.",
          "Nezávislé relaye a minty majú vlastné pravidlá. Linky nemôže vymazať kópie, ktoré si ponechajú tieto služby alebo príjemcovia. Tvoje zákonné práva zostávajú zachované.",
        ],
      },
    ],
  },
};

renderSitePage(<PolicyPage copy={copy} />);
