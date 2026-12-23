import { renderSitePage } from "../renderSitePage";
import { PolicyPage } from "./PolicyPage";

const copy = {
  en: {
    title: "Terms of Service",
    sections: [
      {
        title: "Your keys and data",
        paragraphs: [
          "Linky combines contacts, Nostr messaging and a decentralised bitcoin wallet. You control your keys. Protect your devices, recovery seed and any separate identity key. Back up before clearing data. Linky cannot replace lost keys. You could lose messages and money.",
        ],
      },
      {
        title: "Before you pay",
        paragraphs: [
          "You choose which Cashu mints to trust. Each mint holds the bitcoin backing its ecash and can fail or refuse redemption. Linky normally holds neither that bitcoin nor your spendable ecash. Linky’s hosted Lightning address service can hold incoming ecash for you to claim. On-chain transfers entrust funds to an operator.",
          "Check the recipient, amount, fees and automatic payment settings. Payments can be irreversible. Anyone with a transferable token may spend it first. You are responsible for your agreements with other people. Nothing here limits your mandatory legal rights.",
        ],
      },
      {
        title: "Content and conduct",
        paragraphs: [
          "Share only what you have the right to share. Respect others’ privacy. No scams, spam, harassment, hate, threats, sexually explicit content, violence, child sexual abuse or exploitation, or illegal content, goods or payments. The child safety policy applies across Linky.",
          "You can block people and hide listings. Reports warn your contacts. Send complaints about content or services directly to the contact below. Independent relays and mints set their own rules. Linky cannot remove every copy they or recipients keep.",
        ],
      },
    ],
  },
  cs: {
    title: "Podmínky použití",
    sections: [
      {
        title: "Tvé klíče a data",
        paragraphs: [
          "Linky spojuje kontakty, zprávy přes Nostr a decentralizovanou bitcoinovou peněženku. Klíče ovládáš ty. Chraň svá zařízení, obnovovací seed a případný samostatný klíč identity. Před vymazáním dat si vše zálohuj. Linky ztracené klíče nenahradí. Můžeš přijít o zprávy i peníze.",
        ],
      },
      {
        title: "Než zaplatíš",
        paragraphs: [
          "Sám vybíráš, kterým Cashu mintům důvěřuješ. Každý mint drží bitcoiny, které kryjí jeho elektronickou hotovost, a může selhat nebo odmítnout výplatu. Linky tyto bitcoiny ani tvou elektronickou hotovost běžně nedrží. Služba lightningových adres Linky může držet příchozí prostředky, než si je vyzvedneš. Při on-chain převodech svěřuješ prostředky operátorovi.",
          "Ověř příjemce, částku, poplatky i nastavení automatických plateb. Platby mohou být nevratné. Přenosný token může utratit kdokoli, kdo ho získá jako první. Za své dohody s ostatními odpovídáš ty. Tvá zákonná práva, kterých se nelze vzdát, zůstávají zachována.",
        ],
      },
      {
        title: "Obsah a chování",
        paragraphs: [
          "Sdílej jen to, na co máš právo. Respektuj soukromí ostatních. Zakázány jsou podvody, spam, obtěžování, nenávistné projevy, výhrůžky, sexuálně explicitní obsah, násilí, sexuální zneužívání či vykořisťování dětí a nezákonný obsah, zboží či platby. Pravidla bezpečnosti dětí platí v celé aplikaci.",
          "Můžeš blokovat lidi a skrývat inzeráty. Nahlášením varuješ své kontakty. Stížnosti na obsah nebo služby pošli přímo na kontakt níže. Nezávislé relaye a minty mají vlastní pravidla. Linky nemůže odstranit všechny kopie, které si uloží ony nebo příjemci.",
        ],
      },
    ],
  },
  de: {
    title: "Nutzungsbedingungen",
    sections: [
      {
        title: "Deine Schlüssel und Daten",
        paragraphs: [
          "Linky verbindet Kontakte, Nostr-Nachrichten und eine dezentrale Bitcoin-Wallet. Du kontrollierst deine Schlüssel. Schütze deine Geräte, deinen Wiederherstellungs-Seed und etwaige separate Identitätsschlüssel. Sichere deine Daten vor dem Löschen. Linky kann verlorene Schlüssel nicht ersetzen. Du kannst Nachrichten und Geld verlieren.",
        ],
      },
      {
        title: "Vor der Zahlung",
        paragraphs: [
          "Du entscheidest, welchen Cashu-Mints du vertraust. Jede Mint hält die Bitcoin, die ihr digitales Bargeld decken, und kann ausfallen oder die Einlösung verweigern. Linky hält normalerweise weder diese Bitcoin noch dein digitales Bargeld. Der Lightning-Adressdienst von Linky kann eingehendes digitales Bargeld bis zum Abruf verwahren. Bei On-Chain-Überweisungen vertraust du einem Betreiber Geld an.",
          "Prüfe Empfänger, Betrag, Gebühren und automatische Zahlungen. Zahlungen können unwiderruflich sein. Wer einen übertragbaren Token hat, kann ihn zuerst ausgeben. Für deine Vereinbarungen mit anderen bist du verantwortlich. Zwingende gesetzliche Rechte bleiben unberührt.",
        ],
      },
      {
        title: "Inhalte und Verhalten",
        paragraphs: [
          "Teile nur, was du teilen darfst. Respektiere die Privatsphäre anderer. Verboten sind Betrug, Spam, Belästigung, Hassrede, Drohungen, sexuell explizite Inhalte, Gewalt, sexueller Missbrauch oder sexuelle Ausbeutung von Kindern sowie rechtswidrige Inhalte, Waren und Zahlungen. Die Kinderschutzregeln gelten überall in Linky.",
          "Du kannst Personen blockieren und Inserate ausblenden. Meldungen warnen deine Kontakte. Schick Beschwerden über Inhalte oder Dienste direkt an den Kontakt unten. Unabhängige Relays und Mints haben eigene Regeln. Linky kann nicht alle Kopien bei ihnen oder bei Empfängern löschen.",
        ],
      },
    ],
  },
  sk: {
    title: "Podmienky používania",
    sections: [
      {
        title: "Tvoje kľúče a údaje",
        paragraphs: [
          "Linky spája kontakty, správy cez Nostr a decentralizovanú bitcoinovú peňaženku. Kľúče ovládaš ty. Chráň svoje zariadenia, obnovovací seed a prípadný samostatný kľúč identity. Pred vymazaním údajov si všetko zálohuj. Linky stratené kľúče nenahradí. Môžeš prísť o správy aj peniaze.",
        ],
      },
      {
        title: "Pred platbou",
        paragraphs: [
          "Vyberáš si, ktorým Cashu mintom dôveruješ. Každý mint drží bitcoiny, ktoré kryjú jeho elektronickú hotovosť, a môže zlyhať alebo odmietnuť výplatu. Linky tieto bitcoiny ani tvoju elektronickú hotovosť bežne nedrží. Služba lightningových adries Linky môže držať prichádzajúce prostriedky, kým si ich vyzdvihneš. Pri on-chain prevodoch zveruješ prostriedky operátorovi.",
          "Over príjemcu, sumu, poplatky a nastavenia automatických platieb. Platby môžu byť nevratné. Prenosný token môže minúť každý, kto ho získa ako prvý. Za dohody s ostatnými zodpovedáš ty. Tvoje zákonné práva, ktorých sa nemožno vzdať, zostávajú zachované.",
        ],
      },
      {
        title: "Obsah a správanie",
        paragraphs: [
          "Zdieľaj len to, na čo máš právo. Rešpektuj súkromie ostatných. Zakázané sú podvody, spam, obťažovanie, nenávistné prejavy, vyhrážky, sexuálne explicitný obsah, násilie, sexuálne zneužívanie či vykorisťovanie detí a nezákonný obsah, tovar či platby. Pravidlá bezpečnosti detí platia v celej aplikácii.",
          "Môžeš blokovať ľudí a skrývať inzeráty. Nahlásením varuješ svoje kontakty. Sťažnosti na obsah alebo služby pošli priamo na kontakt nižšie. Nezávislé relaye a minty majú vlastné pravidlá. Linky nemôže odstrániť všetky kópie, ktoré si uložia ony alebo príjemcovia.",
        ],
      },
    ],
  },
};

renderSitePage(<PolicyPage copy={copy} />);
