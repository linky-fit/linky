import type { SiteLocale } from "../sitePreferences";

const parse = (raw: string) => {
  const v = raw.trim().split("|");
  const g = (i: number) => v[i] ?? "";
  return {
    cashuLabel: g(0),
    cashuOptionDescription: g(1),
    collapseOptionsLabel: g(2),
    currencyLabel: g(3),
    expandOptionsLabel: g(4),
    linkyPrimaryAction: g(5),
    lightningAddressLabel: g(6),
    lightningOptionDescription: g(7),
    lightningAddressPlaceholder: g(8),
    loadingToken: g(9),
    noTokenLoaded: g(10),
    openInWalletLabel: g(11),
    pageTitle: g(12),
    payoutIntro: g(13),
    redeemButton: g(14),
    redeemConfirmed: g(15),
    redeemFailed: g(16),
    redeemLnurlComment: g(17),
    redeemSuccessAddress: g(18),
    redeeming: g(19),
    showTokenButton: g(20),
    spentInfo: g(21),
    statusSpent: g(22),
    subtitle: g(23),
    tokenLabel: g(24),
    validUnknown: g(25),
  };
};

export const copy: Record<SiteLocale, ReturnType<typeof parse>> = {
  en: parse(
    "Cashu|Scan the code with your Cashu wallet|Hide options ↑|Units|Show options ↓|Redeem in Linky|Lightning address|Withdraw the funds to your Lightning address.|name@linky.fit|Checking the token with the mint…|Paste a token manually or open the page directly with a token in the URL.|Open in wallet|Create a link to redeem bitcoin to a lightning address|Someone is sending you bitcoin. You can redeem it in the Linky app or in any Lightning wallet.|Redeem to address|Success|Redeem failed.|Redeemed with Linky|Funds redeemed to {address}|Redeeming…|Show token|Someone already redeemed it.|Spent|Paste an existing Cashu token and create a link to redeem bitcoin to a lightning address.|Cashu token|Could not load the token.",
  ),
  cs: parse(
    "Cashu|Nascanujte kód vaší cashu peněženkou|Skrýt možnosti ↑|Jednotky|Další možnosti ↓|Vyzvednout v Linky|Lightning adresa|Vyberte prostředky na vaši lightning adresu.|jmeno@linky.fit|Ověřuji token u mintu…|Vlož token ručně nebo otevři stránku rovnou s tokenem v URL.|Otevřít v peněžence|Vytvoř odkaz pro vyzvednutí bitcoinu na lightning adresu|Někdo vám posílá bitcoin. Vyzvednout si ho můžete v aplikaci Linky nebo jakékoliv lightning peněžence|Vybrat na adresu|Hotovo|Vyzvednutí se nepodařilo.|Vybráno pomocí Linky|Prostředky vybrány na {address}|Vyzvedávám…|Zobrazit token|Už to někdo vybral.|Utraceno|Vložte existující cashu token a vytvořte odkaz, který můžete poslat svému známému.|Cashu token|Nepodařilo se načíst token.",
  ),
  de: parse(
    "Cashu|Scanne den Code mit deiner Cashu-Wallet|Optionen ausblenden ↑|Einheiten|Weitere Optionen ↓|In Linky einlösen|Lightning-Adresse|Lasse das Guthaben an deine Lightning-Adresse auszahlen.|name@linky.fit|Token wird beim Mint geprüft…|Füge einen Token ein oder öffne die Seite direkt mit einem Token in der URL.|In Wallet öffnen|Erstelle einen Link zum Einlösen von Bitcoin an eine Lightning-Adresse|Jemand sendet dir Bitcoin. Du kannst sie in der Linky-App oder jeder Lightning-Wallet einlösen.|An Adresse auszahlen|Erledigt|Einlösen fehlgeschlagen.|Mit Linky eingelöst|Guthaben an {address} ausgezahlt|Wird eingelöst…|Token anzeigen|Jemand hat ihn bereits eingelöst.|Ausgegeben|Füge einen vorhandenen Cashu-Token ein und erstelle einen Link, über den Bitcoin an eine Lightning-Adresse ausgezahlt werden können.|Cashu-Token|Der Token konnte nicht geladen werden.",
  ),
  sk: parse(
    "Cashu|Naskenujte kód vašou cashu peňaženkou|Skryť možnosti ↑|Jednotky|Ďalšie možnosti ↓|Vyzdvihnúť v Linky|Lightning adresa|Vyberte prostriedky na vašu lightning adresu.|meno@linky.fit|Overujem token v minte…|Vlož token ručne alebo otvor stránku rovno s tokenom v URL.|Otvoriť v peňaženke|Vytvor odkaz na vyzdvihnutie bitcoinu na lightning adresu|Niekto vám posiela bitcoin. Vyzdvihnúť si ho môžete v aplikácii Linky alebo v akejkoľvek lightning peňaženke|Vybrať na adresu|Hotovo|Vyzdvihnutie sa nepodarilo.|Vybrané pomocou Linky|Prostriedky vybrané na {address}|Vyzdvihujem…|Zobraziť token|Už to niekto vybral.|Minuté|Vložte existujúci cashu token a vytvorte odkaz, ktorý môžete poslat svojmu známemu.|Cashu token|Nepodarilo sa načítať token.",
  ),
};
