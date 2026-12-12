import { encodeNpub, type Pubkey } from "@linky-fit/linkstr";
import type { CzkAmount } from "./model";
import { language, locale } from "./platform/browser";

const TABLE =
  `tagline|Platební terminál pro QR platby bankou i bitcoinem.|A payment terminal for QR payments by bank or bitcoin.;;loading|Načítám…|Loading…;;back|Zpět|Back;;close|Zavřít|Close;;cancel|Zrušit|Cancel;;save|Uložit|Save;;retry|Zkusit znovu|Try again;;done|Hotovo|Done;;czk|Kč|CZK;;amount|Částka|Amount;;paid|Zaplaceno|Paid;;confirm|Potvrdit|Confirm;;cont|Pokračovat|Continue;;to|Komu|To;;send|Odeslat|Send;;direct|Přímá platba|Direct payment;;paste|Vložit ze schránky|Paste from clipboard;;method|Způsob platby|Payment method;;bank|Banka|Bank;;cash|Hotovost|Cash;;pledge|Zástava|Pledge;;nav|Hlavní sekce|Main sections;;secTerminal|Terminál|Terminal;;secHistory|Historie|History;;secWallet|Peněženka|Wallet;;secSettings|Nastavení|Settings;;stPending|Čeká|Pending;;stCancelled|Zrušeno|Cancelled;;qrUniversal|Univerzální|Universal;;welcomeSetup|Nový podnik|New business;;welcomeRestore|Obnovit existující|Restore existing
setupTitle|Založit obchod|Set up a shop;;setupDesc|Údaje můžete později změnit v nastavení.|You can change these details later in Settings.;;setupNoShop|K této záložní frázi zatím nepatří žádný obchod. Založte ho a začněte přijímat platby.|No shop belongs to this recovery seed yet. Set one up and start accepting payments.;;setupLater|Nastavím později|Set up later;;setupFailed|Obchod se nepodařilo založit. Zkuste to znovu.|The shop could not be set up. Try again.;;shopName|Název obchodu|Shop name;;shopNamePh|Kavárna U Lípy|Linden Tree Café;;shopNameHint|Zákazník ho uvidí jako jméno příjemce.|Customers see it as the recipient's name.;;shopNameLong|Název může mít nejvýš 100 znaků.|The name can have at most 100 characters.;;shopAcc|Číslo účtu|Account number;;shopAccFmt|Zadejte účet ve tvaru číslo/kód banky, např. 2000145399/0800.|Enter the account as number/bank code, e.g. 2000145399/0800.;;shopAccSum|Neplatné číslo účtu (nesedí kontrolní součet). Zkontrolujte překlepy.|Invalid account number (the checksum does not match). Check for typos.;;shopAccBank|Neznámý kód banky.|Unknown bank code.
restoreTitle|Obnovit ze záložní fráze|Restore from recovery seed;;restoreDesc|Vložte záložní frázi obchodu. Správce hesel ji může doplnit sám.|Enter the shop's recovery seed. Your password manager can fill it in.;;restoreField|Záložní fráze|Recovery seed;;restorePasteErr|Schránku se nepodařilo přečíst. Vložte frázi do pole.|The clipboard could not be read. Paste the seed into the field.;;restoreInvalid|Tohle není platná záložní fráze. Zkontrolujte každé slovo.|This is not a valid recovery seed. Check every word.;;restoreSubmit|Obnovit|Restore;;restoringTitle|Obnovuji obchod…|Restoring your shop…;;restoringDesc|Stahuji vaše data ze synchronizačního serveru. Nechte aplikaci otevřenou.|Downloading your data from the sync server. Keep the app open.;;restoringSlow|Zatím nic nedorazilo|Nothing has arrived yet;;restoringSlowDesc|Zkontrolujte připojení k internetu. Pokud k této frázi žádný obchod nepatří, není co obnovit.|Check your internet connection. If no shop belongs to this seed, there is nothing to restore.;;startOver|Začít znovu|Start over
updateAvail|Je k dispozici nová verze Fazole|A new version of Fazole is available;;updateApply|Aktualizovat|Update;;errOtherTab|Fazole je otevřená v jiné záložce|Fazole is open in another tab;;errOtherTabDesc|Zavřete ostatní záložky s Fazolí a načtěte stránku znovu.|Close Fazole's other tabs and reload.;;errStorage|Úložiště zařízení není dostupné|Device storage is unavailable;;errStorageDesc|Tento prohlížeč nemůže ukládat data aplikace (typické pro anonymní režim). Otevřete Fazole v běžném okně.|This browser cannot save app data on this device (typical for private browsing). Open Fazole in a normal window.;;errOpen|Aplikaci se nepodařilo otevřít|Could not open the app;;errOpenDesc|Lokální úložiště se nepodařilo načíst. Zavřete ostatní záložky s Fazolí a zkuste to znovu.|Local storage could not be opened. Close Fazole's other tabs and try again.;;reload|Načíst znovu|Reload;;kpClear|Vymazat|Clear;;kpDelete|Smazat|Delete;;termFailed|Platbu se nepodařilo vytvořit. Zkuste to znovu.|The payment could not be created. Try again.
tipTitle|Chcete přidat spropitné?|Would you like to add a tip?;;tipBase|Částka {0}|Amount {0};;tipCustom|Vlastní spropitné|Custom tip;;tipCustomHint|Zadat částku|Enter an amount;;tipNone|Bez spropitného|No tip;;tipCustomTotal|Celkem {0}|Total {0};;payTitle|Platba|Payment;;payBankQr|QR kód pro platbu {0} z banky|QR code to pay {0} by bank;;payBtcQr|QR kód pro platbu {0} bitcoinem|QR code to pay {0} in bitcoin;;payVs|Variabilní symbol|Variable symbol;;payAcc|Účet|Account;;payRecipient|Příjemce|Recipient;;payCancel|Zrušit platbu|Cancel payment;;payNoAcc|Platby z banky nejsou nastavené|Bank payments are not set up;;payNoAccDesc|Přidejte bankovní účet v Nastavení a zákazníci budou moci platit QR platbou z banky.|Add a bank account in Settings and customers can pay with a bank QR payment.;;openSettings|Otevřít nastavení|Open settings;;payFrom|Od: {0}|From: {0};;payNotFound|Platba nenalezena|Payment not found;;payNotFoundDesc|Možná se ještě nesynchronizovala na toto zařízení.|It may not have synced to this device yet.;;payClosed|Tato platba už není otevřená.|This payment is no longer open.;;backToTerminal|Zpět na terminál|Back to terminal
copyLink|Kopírovat odkaz|Copy link;;copied|Odkaz zkopírován|Link copied;;preparing|Připravuji QR kód…|Preparing the QR code…;;waiting|Čekám na platbu…|Waiting for payment…;;inBitcoin|V bitcoinu|In bitcoin;;rateUnavail|Kurz bitcoinu není dostupný|The bitcoin rate is unavailable;;mintUnreach|Mincovna neodpovídá|The mint is not responding;;unavailHint|Zkuste to znovu, nebo nechte zákazníka zaplatit bankou.|Try again, or let the customer pay by bank.;;btcMin|Bitcoinem od {0}|Bitcoin from {0};;btcMinHint|Menší částku nechte zaplatit bankou, poplatky mincovny by ji skoro celou spotřebovaly.|Let the customer pay a smaller amount by bank; mint fees would eat almost all of it.;;bankUnreach|Banka neodpovídá|The bank is not responding;;bankTokenBad|Token MONETA neplatí|The MONETA token is not valid;;bankTokenHint|Vytvořte v Internet Bance nový a vložte ho v Nastavení.|Create a new one in Internet Banka and paste it in Settings.;;monetaOffer|Banka může platbu potvrdit sama|The bank can confirm the payment itself;;monetaOfferDesc|Účet je u MONETA. Přidejte v Nastavení API token a zaplacení se ukáže bez klepnutí na Zaplaceno.|The account is at MONETA. Add an API token in Settings and the payment shows as paid without tapping Paid.
histEmpty|Zatím žádné platby|No payments yet;;histEmptyDesc|Platby, které vytvoříte v terminálu, i přímé platby z Linky se objeví tady.|Payments you create in the terminal and direct payments from Linky show up here.;;today|Dnes|Today;;yesterday|Včera|Yesterday;;dayTotal|Přijato {0}|Received {0};;tipped|z toho spropitné {0}|incl. {0} tip;;tip|Spropitné|Tip;;total|Celkem|Total;;qrShown|QR kód|QR code;;histDetail|Detail platby|Payment detail;;created|Vytvořeno|Created;;showQr|Zobrazit QR kód|Show QR code;;note|Poznámka|Note;;receivedAt|Přijato|Received;;hide|Smazat|Delete;;hideDesc|Zmizí z historie i z denního součtu. Peníze zůstanou v peněžence.|It disappears from the history and the day total. The money stays in the wallet.;;walletNoRate|Kurz není dostupný|Rate unavailable;;switchUnit|Přepnout mezi Kč a sat|Switch between CZK and sat;;withdrawBtn|Vybrat|Withdraw;;pledgeBtn|Zástava · {0} · zbývá {1} Kč|Pledge · {0} · {1} CZK left;;contactLabel|Kontakt|Contact;;contactPh|jmeno|name;;contactInvalid|Zadejte jméno v Linky, adresu nebo npub.|Enter a Linky name, an address or an npub.;;contactNotFound|{0} v Linky není.|{0} is not in Linky.;;contactUnreach|Kontakt se nepodařilo ověřit. Zkuste to znovu.|The contact could not be checked. Try again.
cashAmtInvalid|Zadejte částku v korunách.|Enter an amount in CZK.;;cashRequested|Žádost o směnu odeslána.|Exchange request sent.;;cashReqFailed|Žádost se nepodařilo odeslat. Zkuste to znovu.|The request could not be sent. Try again.;;cashOfferTitle|Zástava {0} od {1}|{0} pledge from {1};;cashOfferNoAvail|V peněžence na to není dost. {0} vám dá hotovost a přijaté bitcoiny se mu budou automaticky posílat, dokud se částka nesplatí.|The wallet does not hold that much. {0} hands you the cash and every bitcoin payment goes to them until the amount is repaid.;;cashOfferSomeAvail|V peněžence je jen {1}. {0} vám dá hotovost a přijaté bitcoiny se mu budou automaticky posílat, dokud se částka nesplatí.|The wallet holds only {1}. {0} hands you the cash and every bitcoin payment goes to them until the amount is repaid.;;createPledge|Vytvořit zástavu|Create the pledge;;pledgeFailed|Zástavu se nepodařilo zapsat. Zkuste to znovu.|The pledge could not be recorded. Try again.;;pledgeOpenedTitle|Přijato do zástavy {0} od {1}|{0} taken as a pledge from {1};;pledgeOpenedDetail|Každá bitcoinová platba teď putuje tomuto kontaktu, dokud se zástava nesplatí.|Every bitcoin payment now goes to this contact until the pledge is repaid.;;repaid|Splaceno|Repaid;;remaining|Zbývá doplatit|Left to repay;;settling|Poslední splátka se doručuje.|The last repayment is on its way.
wdTitle|Vybrat z peněženky|Withdraw from wallet;;wdTargetPh|jmeno, npub nebo Lightning adresa|name, npub or Lightning address;;wdTargetErr|Zadejte jméno v Linky, npub, Lightning adresu nebo fakturu s částkou.|Enter a Linky name, an npub, a Lightning address or an invoice with an amount.;;wdInvAmt|Faktura na {0} sat|Invoice for {0} sat;;wdScan|Naskenovat QR kód|Scan QR code;;wdScanner|Čtečka QR kódu|QR code scanner;;wdScanErr|Kamera není dostupná. Vložte údaj ručně.|The camera is unavailable. Enter it by hand.;;wdWhole|Celý zůstatek, poplatky se odečtou|Whole balance, fees deducted;;wdAmtErr|Zadejte celé číslo satoshi.|Enter a whole number of sats.;;wdAmtHint|≈ {0} Kč · k dispozici {1} sat|≈ {0} CZK · {1} sat available;;wdAvail|K dispozici {0} sat|{0} sat available;;wdReview|Zkontrolovat|Review;;wdReceives|Příjemce dostane|Recipient gets;;wdFee|Poplatek nejvýš|Fee at most;;wdTotal|Celkem nejvýš|Total at most;;wdSentTitle|Odesláno|Sent;;wdSentDetail|{0} sat odešlo z peněženky.|{0} sat left the wallet.;;wdLinkyDetail|{0} sat dorazí do chatu v Linky.|{0} sat will arrive in the Linky chat.;;wdPendingTitle|Platba se zpracovává|The payment is processing;;wdPendingDetail|Mincovna ji ještě nevyřídila. Zůstatek se upraví, až ji vyřídí.|The mint has not settled it yet. The balance updates once it does.
wdFailLnurl|Lightning adresa neodpověděla. Zkontrolujte ji.|The Lightning address did not respond. Check it.;;wdFailFunds|V peněžence na to není dost peněz i s poplatkem.|The wallet does not hold enough for this and the fee.;;wdFailSmall|Poplatky by spotřebovaly celou částku.|Fees would eat the whole amount.;;wdFailMint|Mincovna neodpovídá. Zkuste to znovu.|The mint is not responding. Try again.;;wdFailPay|Platba se nepovedla. Peníze zůstaly v peněžence.|The payment failed. The money stayed in the wallet.;;setShop|Obchod|Shop;;setShopEdit|Upravit údaje obchodu|Edit shop details;;setShopUnnamed|Podnik bez názvu|Unnamed business;;setTips|Nabízet spropitné|Offer tips;;setBtcQr|Bitcoinový QR kód|Bitcoin QR code;;setSecurity|Zabezpečení|Security;;setReset|Resetovat toto zařízení|Reset this device;;setResetTitle|Resetovat toto zařízení?|Reset this device?;;setResetDesc|Z tohoto zařízení se smaže obchod, historie i peněženka. Bez záložní fráze je už nepůjde obnovit.|The shop, history and wallet are deleted from this device. Without the recovery seed they cannot be restored.;;setResetBtn|Resetovat|Reset;;setLang|Jazyk|Language;;setAbout|O aplikaci|About;;setMint|Mincovna|Mint;;setMintAdd|Přidat mincovnu|Add mint;;setMintUrl|Adresa mincovny|Mint address;;setMintErr|Neplatná adresa mincovny|Not a valid mint address;;setHelp|Pomoc|Help;;setSupport|Kontaktovat podporu|Contact support;;setUnread|Nová odpověď podpory|New reply from support
setMoneta|Potvrzování plateb bankou|Bank payment confirmation;;setMonetaOn|Zapnuto|On;;setMonetaOff|Vypnuto|Off;;setMonetaDesc|Banka sama ohlásí platbu QR kódem, jakmile dorazí na účet. V Internet Bance MONETA otevřete Nastavení › Správa API tokenů, vytvořte token pro účet obchodu s právy „Pasivní – pouze náhled“ a vložte ho sem.|The bank reports a QR payment itself as soon as it reaches the account. In MONETA's Internet Banka open Settings › API token management, create a token for the shop's account with view-only rights and paste it here.;;setMonetaConnect|Připojit|Connect;;setMonetaConnected|Připojeno k účtu {0}. Platby QR kódem se potvrzují samy.|Connected to account {0}. QR payments are confirmed by themselves.;;setMonetaDisconnect|Odpojit|Disconnect;;monetaFailToken|Vložte celý token.|Paste the whole token.;;monetaFailNoAcc|Nejdřív zadejte číslo účtu obchodu.|Enter the shop's account number first.;;monetaFailUnauth|Banka token nepoznala. Zkontrolujte, že je zkopírovaný celý a stále platí.|The bank did not recognize the token. Check that it is copied whole and still valid.;;monetaFailUnreach|Banka neodpovídá. Zkuste to znovu.|The bank is not responding. Try again.;;monetaFailNotVis|Token nevidí účet {0}. Vytvořte ho pro účet obchodu.|The token does not see account {0}. Create it for the shop's account.
supTitle|Podpora|Support;;supEmpty|Jak vám můžeme pomoct?|How can we help?;;supEmptyDesc|Napište nám, s čím potřebujete pomoct.|Write to us about what you need help with.;;supPh|Zpráva pro podporu|Message to support;;supSending|Odesílá se|Sending;;supFailed|Neodesláno|Not sent;;supSendErr|Zprávu se nepodařilo odeslat. Zkuste to znovu.|The message could not be sent. Try again.;;picTitle|Obrázek obchodu|Shop picture;;picDesc|Zákazníci ho uvidí v peněžence, když vám platí. Nahraje se na veřejný server.|Customers see it in their wallet when they pay you. It is uploaded to a public server.;;picChoose|Vybrat obrázek|Choose picture;;picChange|Změnit obrázek|Change picture;;picRemove|Odebrat obrázek|Remove picture;;picCropHelp|Posunutím obrázku vyberte výřez.|Drag the picture to choose the crop.;;picZoom|Přiblížení|Zoom;;picNotImg|Tento soubor nejde otevřít jako obrázek.|This file cannot be opened as a picture.;;picFailed|Obrázek se nepodařilo uložit. Zkontrolujte připojení a zkuste to znovu.|The picture could not be saved. Check your connection and try again.
seedDesc|Záložní fráze je jediná záloha obchodu, jeho historie i peněženky. Uložte si ji do správce hesel, nebo ji zkopírujte na bezpečné místo.|The recovery seed is the only backup of the shop, its history and its wallet. Save it in your password manager, or copy it somewhere safe.;;seedWarn|Frázi nikomu neukazujte. Kdo ji zná, má přístup k obchodu.|Never show the seed to anyone. Whoever knows it can access the shop.;;seedShow|Zobrazit|Show;;seedHide|Skrýt|Hide;;seedCopy|Kopírovat|Copy;;seedCopied|Fráze je zkopírovaná. Vložte ji na bezpečné místo.|Seed copied. Paste it somewhere safe.;;seedCopyErr|Frázi se nepodařilo zkopírovat.|The seed could not be copied.;;seedSave|Uložit do hesel|Save to passwords;;seedSaveReq|Uložení potvrďte v nabídce prohlížeče.|Confirm saving in the browser's prompt.;;seedSaveUnsup|Tento prohlížeč neumí uložit frázi do správce hesel. Zkopírujte ji.|This browser cannot save the seed to a password manager. Copy it instead.;;seedSaveErr|Uložení do správce hesel se nepovedlo.|Saving to the password manager failed.` as const;

type RowKeys<
  S extends string,
  A extends string = never,
> = S extends `${infer E};;${infer R}`
  ? RowKeys<R, A | (E extends `${infer K}|${string}` ? K : never)>
  : A | (S extends `${infer K}|${string}` ? K : never);
type KeysOf<
  S extends string,
  A extends string = never,
> = S extends `${infer L}\n${infer R}`
  ? KeysOf<R, A | RowKeys<L>>
  : A | RowKeys<S>;
export type CopyKey = KeysOf<typeof TABLE>;
const dict = new Map<string, string>(
  TABLE.split(/;;|\n/u).map((e) => {
    const [k = "", cs = "", en = ""] = e.split("|");
    return [k, language === "cs" ? cs : en];
  }),
);
export const t = (key: CopyKey, ...args: readonly string[]): string =>
  (dict.get(key) ?? "").replace(
    /\{(\d)\}/gu,
    (_, i: string) => args[Number(i)] ?? "",
  );
export const copy = {
  sat: "sat",
  czkAmount: (a: string) => `${a} ${t("czk")}`,
  satAmount: (s: string) => `${s} sat`,
  approxCzk: (a: string) => `≈ ${a} ${t("czk")}`,
  sections: {
    terminal: t("secTerminal"),
    history: t("secHistory"),
    wallet: t("secWallet"),
    settings: t("secSettings"),
  },
  methods: { bank: t("bank"), lightning: "Lightning", cashu: "Cashu" },
  statuses: {
    pending: t("stPending"),
    paid: t("paid"),
    cancelled: t("stCancelled"),
  },
  bitcoinQrModes: {
    universal: t("qrUniversal"),
    cashu: "Cashu",
    lightning: "Lightning",
  },
  wdFailures: {
    "lnurl-failed": t("wdFailLnurl"),
    "insufficient-funds": t("wdFailFunds"),
    "amount-too-small": t("wdFailSmall"),
    "mint-unreachable": t("wdFailMint"),
    "payment-failed": t("wdFailPay"),
  },
  monetaFailures: {
    "invalid-token": t("monetaFailToken"),
    "no-account": t("monetaFailNoAcc"),
    unauthorized: t("monetaFailUnauth"),
    unreachable: t("monetaFailUnreach"),
    "account-not-visible": (a: string) => t("monetaFailNotVis", a),
  },
};
const nf = (o: Intl.NumberFormatOptions) => new Intl.NumberFormat(locale, o);
export const czkV = (a: CzkAmount) =>
  nf({
    minimumFractionDigits: a % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(a / 100);
export const czk = (a: CzkAmount) => copy.czkAmount(czkV(a));
export const whole = (v: number) => nf({ maximumFractionDigits: 0 }).format(v);
export const czkWV = (a: CzkAmount) => whole(Math.round(a / 100));
export const czkW = (a: CzkAmount) => copy.czkAmount(czkWV(a));
const parts = new Intl.NumberFormat(locale).formatToParts(1000.5);
const sep = (p: "group" | "decimal") =>
  parts.find((x) => x.type === p)?.value ?? "";
export const numSep = { group: sep("group"), decimal: sep("decimal") };
const dt = (s: number, o: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(locale, o).format(s * 1000);
export const fmtTime = (s: number) =>
  dt(s, { hour: "2-digit", minute: "2-digit" });
export const fmtDay = (s: number) =>
  dt(s, { weekday: "long", day: "numeric", month: "long" });
export const fmtDT = (s: number) =>
  dt(s, { dateStyle: "medium", timeStyle: "short" });
export const shortNpub = (pk: Pubkey) => {
  const n = encodeNpub(pk);
  return `${n.slice(0, 10)}…${n.slice(-4)}`;
};
export const shorten = (s: string, max = 32) =>
  s.length > max ? `${s.slice(0, 14)}…${s.slice(-8)}` : s;
