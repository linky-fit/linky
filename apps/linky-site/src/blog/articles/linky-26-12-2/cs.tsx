import { DemoFigure, FigureRow, Heading, Paragraph, Term } from "../../prose";

export function Body() {
  return (
    <>
      <Paragraph>
        Mia píše, že se jí koláč povedl. Hlásič kouře má jiný názor. Na iOS a
        Androidu stačí zprávu podržet, posunout prst nahoru na 😂 a pustit.
        Chcete radši odpovědět? Sjeďte dolů na <Term>Odpovědět</Term>. Celou
        dobu můžete nechat prst na displeji.
      </Paragraph>
      <Paragraph>
        Konverzace se otevírají rychleji a pole pro zprávu se pohybuje spolu s
        klávesnicí. Zpráva, kterou si přečtete na počítači, zůstane přečtená i v
        telefonu. Oznámení se seskupují podle konverzace a ukazují jméno
        odesílatele i text zprávy. Zprávu dešifruje až váš telefon.
      </Paragraph>
      <Heading>Profil na NFC štítku</Heading>
      <Paragraph>
        Chcete vizitku, ke které stačí přiložit telefon? Na iPhonu nebo telefonu
        s Androidem a podporou NFC otevřete svůj profil, klepněte na{" "}
        <Term>Nahrát na tag</Term> a přiložte štítek k telefonu. Linky na něj
        zapíše odkaz na váš profil. Po přiložení telefonu si ho druhý člověk
        může otevřít v Linky nebo prohlédnout v prohlížeči.
      </Paragraph>
      <FigureRow>
        <DemoFigure
          screen="message-hold"
          caption="Podržte zprávu, posuňte prst na emoji a pusťte."
        />
        <DemoFigure
          screen="nfc-profile"
          caption="Zápis odkazu na profil na NFC štítek na Androidu."
        />
      </FigureRow>
      <Paragraph>
        Na štítek můžete nahrát i Cashu token. Na Androidu přiložením telefonu
        ke štítku s kontaktem, tokenem nebo přihlašovacím odkazem otevřete
        Linky.
      </Paragraph>
      <Heading>Platba bez čekání na odhad poplatku</Heading>
      <Paragraph>
        Při potvrzování Lightning faktury můžete na <Term>Zaplatit</Term>{" "}
        klepnout rovnou. Na odhad poplatku si klidně počkejte, ale tlačítko
        funguje, i když odhad nedorazí. Linky nově zaplatí také Cashu žádosti o
        platbu z Macadamie a dalších peněženek, které používají NUT-26.
      </Paragraph>
      <Heading>Co se stane po aktualizaci?</Heading>
      <Paragraph>
        Na Androidu zůstanete přihlášení. Kontakty, konverzace i peněženka se
        obnoví ze synchronizace, aniž byste museli zadávat obnovovací seed. Na
        obou platformách v pokročilém nastavení zvlášť uvidíte, kterou verzi
        právě používáte a odkud vám přijdou další aktualizace. Před přechodem na
        Nightly vás Linky upozorní na rizika.
      </Paragraph>
    </>
  );
}
