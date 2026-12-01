import { BulletList, TextLink } from "@linky-fit/ui";
import { DemoFigure, FigureRow, Heading, Paragraph, Term } from "../../prose";

export function Body() {
  return (
    <>
      <Paragraph>
        Vyšel Linky 26.12.1. Potvrzené Lightning platby teď zastropují poplatek
        na částce z dialogu, neodpovídající mint už nezablokuje platby a
        konverzace udrží vaše rozepsané zprávy tam, kam patří.
      </Paragraph>

      <Heading>Zastropované poplatky u potvrzených Lightning plateb</Heading>
      <Paragraph>
        Když Lightning faktura překročí váš <Term>Limit autoplatby</Term>, Linky
        nejdřív otevře potvrzovací dialog. Doteď šlo klepnout na{" "}
        <Term>Zaplatit</Term> dřív, než mint vrátil odhad poplatku, nebo platba
        mohla stát víc. Teď tlačítko <Term>Zaplatit</Term> počká, až mint
        poplatek spočítá, a platba stojí nejvýš tolik, kolik dialog ukázal.
      </Paragraph>
      <Paragraph>
        Rychlejší je i placení na Lightning adresu. Peněženky s dlouhou historií
        zůstávají rychlé, protože platby už nebrzdí pomalé zápisy na pozadí.
      </Paragraph>

      <Heading>Platby jedou dál i při výpadku mintu nebo spojení</Heading>
      <Paragraph>
        Když mint s největší částí vašeho zůstatku přestane odpovídat, Linky vás
        už nezablokuje. Vybere jiný mint, na kterém máte dost, a zaplatí z něj.
      </Paragraph>
      <Paragraph>
        Pokud uprostřed platby vypadne spojení, nemusíte pouštět ruční obnovu.
        Saty se vám do zůstatku vrátí samy při další platbě z toho samého mintu.
      </Paragraph>

      <Heading>Přehlednější konverzace a bannery</Heading>
      <Paragraph>
        Když v delší konverzaci odrolujete nahoru, tlačítko pro návrat dolů vás
        hodí rovnou na nejnovější zprávu a nechá kurzor v poli pro psaní.
      </Paragraph>
      <Paragraph>
        Rozepsaná zpráva teď zůstane v konverzaci, ve které jste ji napsali, a
        nepřeleze do dalšího kontaktu, který otevřete. Banner o dokončené platbě
        navíc můžete prstem rovnou odsunout nahoru.
      </Paragraph>
      <FigureRow>
        <DemoFigure
          screen="lightning-confirm"
          caption="Platba Lightning faktury na 15 000 sat. Zaplatit počká na odhad poplatku od mintu, zastropuje ho a vrátí se do Peněženky s bannerem Odesláno."
        />
        <DemoFigure
          screen="chat-jump"
          caption="Skok na nejnovější zprávu v odrolované konverzaci, rozepsání zprávy, přepnutí na jiný kontakt bez jejího přenesení a návrat k odeslání."
        />
      </FigureRow>

      <Heading>Další opravy v této verzi</Heading>
      <BulletList
        items={[
          <>
            Při použití vlastního nsec zůstane Lightning adresa, kterou už má
            jeho profil.
          </>,
          <>
            Upozornění na obrazovkách placení, třeba když nemáte dost na
            zůstatku, se teď ukazují pod částkou a už neposouvají klávesnici.
          </>,
          <>
            Smazaná nebo pozastavená nabídka zmizí i kontaktům, ke kterým se
            dostala jako předaná nabídka od někoho dalšího.
          </>,
          <>
            Vložení faktury na obrazovce <Term>Přijmout</Term> už nespustí
            odeslání platby.
          </>,
          <>
            Popisy Lightning faktur se surovými LNURL metadaty se teď zobrazují
            jako běžný text.
          </>,
          <>
            Sekce pro vývojáře v <Term>Nastavení</Term> se teď jmenuje{" "}
            <Term>Pokročilé</Term> a obrazovky <Term>Nastavení</Term>,{" "}
            <Term>Peněženka</Term> i skener jsou přehlednější.
          </>,
        ]}
      />

      <Heading>Chcete novinky dřív? Zkuste nightly</Heading>
      <Paragraph>
        Pokud nechcete čekat na release, používejte nightly na{" "}
        <TextLink href="https://nightly.app.linky.fit">
          nightly.app.linky.fit
        </TextLink>
        . Nasazuje se tam každá změna, kterou sloučíme do mainu, a běží na
        stejných produkčních Nostr a Evolu relayích i mintech jako release.
        Všechno z tohoto článku tam běželo jako první.
      </Paragraph>
      <Paragraph>
        Počítejte s tím, že občas něco drhne. Když na to narazíte, dejte nám
        vědět.
      </Paragraph>
    </>
  );
}
