import type { Article } from "../../article";
import { dejv } from "../../authors";

export const article: Article = {
  publishedOn: "2026-12-01",
  author: dejv,
  cover: "/blog/linky-26-12-1/cover.jpg",
  translations: {
    en: {
      title:
        "Linky 26.12.1: capped Lightning fees, fallback mints and tidier conversations",
      description:
        "Confirmed Lightning payments never cost more than the quoted fee, an unresponsive mint no longer blocks you, and conversations keep your unsent drafts where you typed them.",
      coverAlt:
        "Two Linky screens: Wallet showing a settled 15,000 sat Lightning payment banner, and a conversation after jumping to the latest message and sending a saved draft",
      body: `
Linky 26.12.1 is out. Confirmed Lightning payments now cap the fee at what the dialog showed, an unresponsive mint no longer blocks your wallet, and conversations keep your unsent drafts where you typed them.
## Capped fees on confirmed Lightning payments
When a Lightning invoice sits above your {{Auto-pay limit}}, Linky opens a confirmation dialog first. Until now you could tap {{Pay}} before the mint returned its fee quote, or end up paying more than the estimate. Now {{Pay}} waits until the mint quotes the fee, and the payment costs at most what the dialog shows.
Paying a Lightning address is faster too. Busy wallets with long histories stay fast as well, because slow background writes no longer hold payments up.
## Payments keep going when a mint or connection drops
If the mint holding most of your balance stops answering, Linky no longer blocks you. It picks another mint with enough balance and pays from there instead.
If your connection drops in the middle of a payment, you do not need to run a manual restore. The sats return to your balance automatically on your next payment from that mint.
## Tidier conversations and swipeable banners
When you scroll up in a long conversation, a jump-to-latest button now drops you straight back to the newest message and keeps the input field focused.
Unsent drafts stay with the conversation you typed them in, instead of carrying over into the next contact you open. Once a payment settles, you can swipe its confirmation banner up to dismiss it right away.
@row
@demo lightning-confirm | Paying a 15,000 sat Lightning invoice. Pay waits for the mint's fee quote, caps the fee there, and returns to Wallet with a Sent banner.
@demo chat-jump | Jumping back to the latest message in a scrolled conversation, typing a draft, switching to another contact without carrying it over, then returning to send it.
@end
## Also fixed in this release
- Pasting your own nsec as a custom identity keeps the Lightning address its profile already has.
- Warnings on payment screens, such as not having enough balance, now appear under the amount and no longer shift the keypad.
- Deleting or pausing a listing also removes it for contacts who received it as a passed-on listing.
- Pasting an invoice on the {{Receive}} screen no longer starts a payment.
- Lightning invoice descriptions carrying raw LNURL metadata now show as plain text.
- The Developer section in {{Settings}} is now {{Advanced}}, and {{Settings}}, {{Wallet}} and the scanner have less layout clutter.
## Want features earlier? Try nightly
If you don't want to wait for a release, use nightly at [nightly.app.linky.fit](https://nightly.app.linky.fit). It deploys every change we merge to main and talks to the same production relays, mints and Evolu relays as the release. Everything in this post ran there first.
Expect rough edges. When you hit one, tell us.`,
    },
    cs: {
      title:
        "Linky 26.12.1: zastropované Lightning poplatky, záložní minty a přehlednější konverzace",
      description:
        "Potvrzené Lightning platby nestojí víc než ukázaný poplatek, neodpovídající mint vás už nezablokuje a rozepsané zprávy zůstanou v konverzaci, kam patří.",
      coverAlt:
        "Dvě obrazovky Linky: Peněženka s bannerem o zaplacené Lightning platbě za 15 000 sat a konverzace po skoku na nejnovější zprávu a odeslání uloženého konceptu",
      body: `
Vyšel Linky 26.12.1. Potvrzené Lightning platby teď zastropují poplatek na částce z dialogu, neodpovídající mint už nezablokuje platby a konverzace udrží vaše rozepsané zprávy tam, kam patří.
## Zastropované poplatky u potvrzených Lightning plateb
Když Lightning faktura překročí váš {{Limit autoplatby}}, Linky nejdřív otevře potvrzovací dialog. Doteď šlo klepnout na {{Zaplatit}} dřív, než mint vrátil odhad poplatku, nebo platba mohla stát víc. Teď tlačítko {{Zaplatit}} počká, až mint poplatek spočítá, a platba stojí nejvýš tolik, kolik dialog ukázal.
Rychlejší je i placení na Lightning adresu. Peněženky s dlouhou historií zůstávají rychlé, protože platby už nebrzdí pomalé zápisy na pozadí.
## Platby jedou dál i při výpadku mintu nebo spojení
Když mint s největší částí vašeho zůstatku přestane odpovídat, Linky vás už nezablokuje. Vybere jiný mint, na kterém máte dost, a zaplatí z něj.
Pokud uprostřed platby vypadne spojení, nemusíte pouštět ruční obnovu. Saty se vám do zůstatku vrátí samy při další platbě z toho samého mintu.
## Přehlednější konverzace a bannery
Když v delší konverzaci odrolujete nahoru, tlačítko pro návrat dolů vás hodí rovnou na nejnovější zprávu a nechá kurzor v poli pro psaní.
Rozepsaná zpráva teď zůstane v konverzaci, ve které jste ji napsali, a nepřeleze do dalšího kontaktu, který otevřete. Banner o dokončené platbě navíc můžete prstem rovnou odsunout nahoru.
@row
@demo lightning-confirm | Platba Lightning faktury na 15 000 sat. Zaplatit počká na odhad poplatku od mintu, zastropuje ho a vrátí se do Peněženky s bannerem Odesláno.
@demo chat-jump | Skok na nejnovější zprávu v odrolované konverzaci, rozepsání zprávy, přepnutí na jiný kontakt bez jejího přenesení a návrat k odeslání.
@end
## Další opravy v této verzi
- Při použití vlastního nsec zůstane Lightning adresa, kterou už má jeho profil.
- Upozornění na obrazovkách placení, třeba když nemáte dost na zůstatku, se teď ukazují pod částkou a už neposouvají klávesnici.
- Smazaná nebo pozastavená nabídka zmizí i kontaktům, ke kterým se dostala jako předaná nabídka od někoho dalšího.
- Vložení faktury na obrazovce {{Přijmout}} už nespustí odeslání platby.
- Popisy Lightning faktur se surovými LNURL metadaty se teď zobrazují jako běžný text.
- Sekce pro vývojáře v {{Nastavení}} se teď jmenuje {{Pokročilé}} a obrazovky {{Nastavení}}, {{Peněženka}} i skener jsou přehlednější.
## Chcete novinky dřív? Zkuste nightly
Pokud nechcete čekat na release, používejte nightly na [nightly.app.linky.fit](https://nightly.app.linky.fit). Nasazuje se tam každá změna, kterou sloučíme do mainu, a běží na stejných produkčních Nostr a Evolu relayích i mintech jako release. Všechno z tohoto článku tam běželo jako první.
Počítejte s tím, že občas něco drhne. Když na to narazíte, dejte nám vědět.`,
    },
  },
};
