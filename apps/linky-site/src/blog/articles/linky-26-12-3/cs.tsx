import { DemoFigure, FigureRow, Heading, Paragraph, Term } from "../../prose";

export function Body() {
  return (
    <>
      <Paragraph>
        Mia vám poslala svou půlku za lístky na koncert, 2100 sat z Cashu mintu,
        který jste ještě nepoužili. Klepněte na <Term>Zkontrolovat token</Term>{" "}
        a uvidíte, kdo kolik poslal. Po klepnutí na název mintu zjistíte, které
        z vašich kontaktů mu už důvěřují a jak ho lidé hodnotí na Nostru.
        Hodnocení může napsat kdokoli, takže hvězdičky berte s rezervou.
      </Paragraph>
      <Paragraph>
        Platby z nového mintu zůstávají mimo váš zůstatek, dokud se
        nerozhodnete. Volbou <Term>Důvěřovat mintu</Term> necháte peníze u něj.
        Pokud máte výchozí mint, přes{" "}
        <Term>Vždy převést do výchozího mintu</Term> na něj převedete tuto i
        budoucí platby ze stejného mintu. Rozhodnout se můžete i později v
        peněžence v sekci <Term>Platby z nových mintů</Term>.
      </Paragraph>
      <Paragraph>
        Linky ve výchozím nastavení sdílí vaše důvěryhodné minty s kontakty.
        Chcete si seznam nechat pro sebe? V sekci <Term>Minty</Term> vypněte{" "}
        <Term>Sdílet důvěryhodné minty s kontakty</Term>. O Cashu teď požádáte i
        bez výchozího mintu a vyberete ho, až budete chtít Lightning. Máte
        peníze u více mintů? Přes <Term>Odeslat z mintu</Term> si zvolíte, ze
        kterého zaplatíte.
      </Paragraph>
      <FigureRow>
        <DemoFigure
          screen="mint-review"
          caption="Mia pošle 2100 sat za lístky na koncert. Klepnutím zkontrolujete mint a uvidíte, kdo mu důvěřuje."
        />
        <DemoFigure
          screen="pin-conversation"
          caption="Přejetím doprava připnete skupinu pro sobotní vyjížďku na kole nad ostatní."
        />
      </FigureRow>
      <Heading>Skupinové konverzace pro všechny</Heading>
      <Paragraph>
        Skupinovou konverzaci teď založí každý. Otevřete + a klepněte nahoře na
        ikonu dvou lidí. V sekci <Term>Účastníci</Term> skupinu přejmenujete.
        Uvnitř pošlete šifrované fotky, odpovíte, upravíte zprávu, přidáte
        reakci a uvidíte, kdo ji četl. Přejetím doprava připnete libovolnou
        konverzaci, třeba sobotní vyjížďku na kole, pod <Term>Připnuté</Term> na
        všech zařízeních.
      </Paragraph>
      <Heading>Sdílení z jiných aplikací a zkratky na klávesnici</Heading>
      <Paragraph>
        Na Androidu pošlete text, odkazy, fotky i PDF z jiných aplikací rovnou
        kontaktu v Linky. Na počítači šipkou ↑ v prázdném poli upravíte poslední
        zprávu, Esc zruší úpravu nebo vás vrátí zpět a částky při placení
        napíšete na klávesnici.
      </Paragraph>
      <Paragraph>
        V této verzi jsou také hlasové hovory jako velmi experimentální funkce,
        ve výchozím nastavení vypnutá v <Term>Nastavení</Term> →{" "}
        <Term>Experimentální funkce</Term>.
      </Paragraph>
    </>
  );
}
