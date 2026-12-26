export const cs = {
  appTagline: "Platební terminál pro QR platby bankou i bitcoinem.",
  loading: "Načítám…",
  back: "Zpět",
  close: "Zavřít",
  cancel: "Zrušit",
  save: "Uložit",
  retry: "Zkusit znovu",
  done: "Hotovo",
  czk: "Kč",
  sat: "sat",
  czkAmount: (amount: string) => `${amount} Kč`,
  satAmount: (sats: string) => `${sats} sat`,
  approxCzk: (amount: string) => `≈ ${amount} Kč`,

  welcome: {
    setupShop: "Nový podnik",
    restore: "Obnovit existující",
  },

  setup: {
    title: "Založit obchod",
    description: "Údaje můžete později změnit v nastavení.",
    noShopDescription:
      "K této záložní frázi zatím nepatří žádný obchod. Založte ho a začněte přijímat platby.",
    submit: "Pokračovat",
    later: "Nastavím později",
    failed: "Obchod se nepodařilo založit. Zkuste to znovu.",
  },

  shopFields: {
    name: "Název obchodu",
    namePlaceholder: "Kavárna U Lípy",
    nameHint: "Zákazník ho uvidí jako jméno příjemce.",
    nameTooLong: "Název může mít nejvýš 100 znaků.",
    account: "Číslo účtu",
    accountPlaceholder: "2000145399/0800",
    accountValid: (bank: string, iban: string) => `${bank} · ${iban}`,
    accountInvalidFormat:
      "Zadejte účet ve tvaru číslo/kód banky, např. 2000145399/0800.",
    accountInvalidChecksum:
      "Neplatné číslo účtu (nesedí kontrolní součet). Zkontrolujte překlepy.",
    accountUnknownBank: "Neznámý kód banky.",
  },

  restore: {
    title: "Obnovit ze záložní fráze",
    description:
      "Vložte záložní frázi obchodu. Správce hesel ji může doplnit sám.",
    field: "Záložní fráze",
    paste: "Vložit ze schránky",
    pasteFailed: "Schránku se nepodařilo přečíst. Vložte frázi do pole.",
    invalid: "Tohle není platná záložní fráze. Zkontrolujte každé slovo.",
    submit: "Obnovit",
  },

  restoring: {
    title: "Obnovuji obchod…",
    description:
      "Stahuji vaše data ze synchronizačního serveru. Nechte aplikaci otevřenou.",
    slowTitle: "Zatím nic nedorazilo",
    slowDescription:
      "Zkontrolujte připojení k internetu. Pokud k této frázi žádný obchod nepatří, není co obnovit.",
    startOver: "Začít znovu",
  },

  update: {
    available: "Je k dispozici nová verze Fazole",
    apply: "Aktualizovat",
  },

  openFailed: {
    otherTabTitle: "Fazole je otevřená v jiné záložce",
    otherTabDescription:
      "Zavřete ostatní záložky s Fazolí a načtěte stránku znovu.",
    storageUnavailableTitle: "Úložiště zařízení není dostupné",
    storageUnavailableDescription:
      "Tento prohlížeč nemůže ukládat data aplikace (typické pro anonymní režim). Otevřete Fazole v běžném okně.",
    title: "Aplikaci se nepodařilo otevřít",
    description:
      "Lokální úložiště se nepodařilo načíst. Zavřete ostatní záložky s Fazolí a zkuste to znovu.",
    reload: "Načíst znovu",
  },

  navigation: "Hlavní sekce",
  sections: {
    terminal: "Terminál",
    history: "Historie",
    wallet: "Peněženka",
    settings: "Nastavení",
  },

  terminal: {
    amount: "Částka",
    keypadClear: "Vymazat",
    keypadDelete: "Smazat",
    request: "Potvrdit",
    failed: "Platbu se nepodařilo vytvořit. Zkuste to znovu.",
    directReceived: "Přímá platba",
  },

  tips: {
    title: "Chcete přidat spropitné?",
    base: "Cena objednávky",
    added: (amount: string) => `+${amount}`,
    custom: "Vlastní spropitné",
    customHint: "Zadat částku",
    none: "Bez spropitného",
    customTotal: (amount: string) => `Celkem ${amount}`,
    confirm: "Potvrdit",
  },

  payment: {
    title: "Platba",
    method: "Způsob platby",
    bank: "Převod",
    bitcoin: "Bitcoin",
    bankQr: (amount: string) => `QR kód pro platbu ${amount} z banky`,
    bitcoinQr: (amount: string) => `QR kód pro platbu ${amount} bitcoinem`,
    vs: "Variabilní symbol",
    account: "Účet",
    recipient: "Příjemce",
    markPaid: "Zaplaceno",
    cancel: "Zrušit platbu",
    noAccountTitle: "Platby z banky nejsou nastavené",
    noAccountDescription:
      "Přidejte bankovní účet v Nastavení a zákazníci budou moci platit QR platbou z banky.",
    openSettings: "Otevřít nastavení",
    paidTitle: "Zaplaceno",
    paidFrom: (name: string) => `Od: ${name}`,
    notFound: "Platba nenalezena",
    notFoundDescription: "Možná se ještě nesynchronizovala na toto zařízení.",
    closed: "Tato platba už není otevřená.",
    backToTerminal: "Zpět na terminál",
    copied: "Zkopírováno",
    otherQr: "Jiné QR",
    preparing: "Připravuji QR kód…",
    waiting: "Čekám na platbu…",
    sats: "V bitcoinu",
    rateUnavailable: "Kurz bitcoinu není dostupný",
    mintUnreachable: "Mincovna neodpovídá",
    unavailableHint: "Zkuste to znovu, nebo nechte zákazníka zaplatit bankou.",
    minimum: (amount: string) => `Bitcoinem od ${amount}`,
    minimumHint:
      "Menší částku nechte zaplatit bankou, poplatky mincovny by ji skoro celou spotřebovaly.",
    bankUnreachable: "Banka neodpovídá",
    bankTokenInvalid: "Token MONETA neplatí",
    bankTokenInvalidHint:
      "Vytvořte v Internet Bance nový a vložte ho v Nastavení.",
    monetaOfferTitle: "Banka může platbu potvrdit sama",
    monetaOfferDescription:
      "Účet je u MONETA. Přidejte v Nastavení API token a zaplacení se ukáže bez klepnutí na Zaplaceno.",
  },

  methods: {
    bank: "Banka",
    lightning: "Lightning",
    cashu: "Cashu",
  },

  statuses: {
    pending: "Čeká",
    paid: "Zaplaceno",
    cancelled: "Zrušeno",
  },

  history: {
    emptyTitle: "Zatím žádné platby",
    emptyDescription:
      "Platby, které vytvoříte v terminálu, i přímé platby z Linky se objeví tady.",
    today: "Dnes",
    yesterday: "Včera",
    dayTotal: (amount: string) => `Přijato ${amount}`,
    row: (...parts: readonly string[]) => parts.join(" · "),
    bitcoinCzk: (amount: string) => `~${amount}`,
    tipped: (tip: string) => `z toho spropitné ${tip}`,
    amount: "Částka",
    tip: "Spropitné",
    total: "Celkem",
    qrShown: "QR kód",
    detail: "Detail platby",
    method: "Způsob platby",
    created: "Vytvořeno",
    paidAt: "Zaplaceno",
    unsaved: "Zaplaceno · neuloženo",
    unsavedDescription:
      "Saty už máte v peněžence a platba se počítá do denního součtu. Pokud aplikaci načtete znovu před uložením platby, uvidíte ji opět ve stavu „Čeká“.",
    showQr: "Zobrazit QR kód",
    direct: "Přímá platba",
    note: "Poznámka",
    directAmount: (sats: string, czk: string | null) =>
      czk === null ? `${sats} sat` : `${sats} sat · ≈ ${czk} Kč`,
    receivedAt: "Přijato",
    hide: "Smazat",
    hideConfirmDescription:
      "Zmizí z historie i z denního součtu. Peníze zůstanou v peněžence.",
  },

  wallet: {
    rateUnavailable: "Kurz není dostupný",
    switchUnit: "Přepnout mezi Kč a sat",
    withdraw: "Odeslat",
    cash: "Požádat o hotovost",
  },

  contact: {
    label: "Kontakt",
    placeholder: "jmeno",
    invalid: "Zadejte jméno v Linky, adresu nebo npub.",
    notFound: (address: string) => `${address} v Linky není.`,
    unreachable: "Kontakt se nepodařilo ověřit. Zkuste to znovu.",
  },

  cash: {
    title: "Požádat o hotovost",
    amount: "Částka",
    amountInvalid: "Zadejte částku v korunách.",
    submit: "Požádat",
    requested: "Žádost odešla podpoře. Ozve se vám v chatu podpory.",
    requestFailed: "Žádost se nepodařilo odeslat. Zkuste to znovu.",
  },

  withdraw: {
    title: "Odeslat z peněženky",
    target: "Příjemce",
    targetPlaceholder: "jmeno, npub nebo Lightning adresa",
    targetInvalid:
      "Zadejte jméno v Linky, npub, Lightning adresu nebo fakturu s částkou.",
    invoiceAmount: (sats: string) => `Faktura na ${sats} sat`,
    paste: "Vložit ze schránky",
    scan: "Naskenovat QR kód",
    scanner: "Čtečka QR kódu",
    scannerUnavailable: "Kamera není dostupná. Vložte údaj ručně.",
    amount: "Částka",
    amountWhole: "Celý zůstatek, poplatky se odečtou",
    amountInvalid: "Zadejte celé číslo satoshi.",
    amountInvalidCzk: "Zadejte částku v korunách.",
    switchUnit: "Přepnout mezi Kč a sat",
    amountSatsHint: (sats: string, available: string) =>
      `≈ ${sats} sat · k dispozici ${available} sat`,
    amountHint: (czk: string, sats: string) =>
      `≈ ${czk} Kč · k dispozici ${sats} sat`,
    available: (sats: string) => `K dispozici ${sats} sat`,
    review: "Zkontrolovat",
    to: "Komu",
    receives: "Příjemce dostane",
    fee: "Poplatek nejvýš",
    total: "Celkem nejvýš",
    submit: "Odeslat",
    sentTitle: "Odesláno",
    sentDetail: (sats: string) => `${sats} sat odešlo z peněženky.`,
    linkySentDetail: (sats: string) => `${sats} sat dorazí do chatu v Linky.`,
    pendingTitle: "Platba se zpracovává",
    pendingDetail:
      "Mincovna ji ještě nevyřídila. Zůstatek se upraví, až ji vyřídí.",
    failures: {
      "lnurl-failed": "Lightning adresa neodpověděla. Zkontrolujte ji.",
      "insufficient-funds": "V peněžence na to není dost peněz i s poplatkem.",
      "amount-too-small": "Poplatky by spotřebovaly celou částku.",
      "mint-unreachable": "Mincovna neodpovídá. Zkuste to znovu.",
      "payment-failed": "Platba se nepovedla. Peníze zůstaly v peněžence.",
      "request-unpayable": "Tuto žádost o platbu nejde zaplatit.",
    },
  },

  settings: {
    shop: "Obchod",
    shopEdit: "Upravit údaje obchodu",
    shopUnnamed: "Podnik bez názvu",
    offerTips: "Nabízet spropitné",
    bitcoinQr: "Bitcoinový QR kód",
    bitcoinQrModes: {
      universal: "Univerzální",
      cashu: "Cashu",
      lightning: "Lightning",
    },
    security: "Zabezpečení",
    recoverySeed: "Záložní fráze",
    reset: "Resetovat toto zařízení",
    resetConfirmTitle: "Resetovat toto zařízení?",
    resetConfirmDescription:
      "Z tohoto zařízení se smaže obchod, historie i peněženka. Bez záložní fráze je už nepůjde obnovit.",
    resetConfirm: "Resetovat",
    language: "Jazyk",
    about: "O aplikaci",
    mint: "Mincovna",
    mintAdd: "Přidat mincovnu",
    mintUrl: "Adresa mincovny",
    mintUrlInvalid: "Neplatná adresa mincovny",
    help: "Pomoc",
    contactSupport: "Kontaktovat podporu",
    unreadSupport: "Nová odpověď podpory",
    moneta: "Potvrzování plateb bankou",
    monetaOn: "Zapnuto",
    monetaOff: "Vypnuto",
    monetaTitle: "MONETA API",
    monetaDescription:
      "Banka sama ohlásí platbu QR kódem, jakmile dorazí na účet. V Internet Bance MONETA otevřete Nastavení › Správa API tokenů, vytvořte token pro účet obchodu s právy „Pasivní – pouze náhled“ a vložte ho sem.",
    monetaToken: "API token",
    monetaConnect: "Připojit",
    monetaConnected: (account: string) =>
      `Připojeno k účtu ${account}. Platby QR kódem se potvrzují samy.`,
    monetaDisconnect: "Odpojit",
    monetaFailures: {
      "invalid-token": "Vložte celý token.",
      "no-account": "Nejdřív zadejte číslo účtu obchodu.",
      unauthorized:
        "Banka token nepoznala. Zkontrolujte, že je zkopírovaný celý a stále platí.",
      unreachable: "Banka neodpovídá. Zkuste to znovu.",
      "account-not-visible": (account: string) =>
        `Token nevidí účet ${account}. Vytvořte ho pro účet obchodu.`,
    },
  },
  support: {
    title: "Podpora",
    emptyTitle: "Jak vám můžeme pomoct?",
    emptyDescription: "Napište nám, s čím potřebujete pomoct.",
    placeholder: "Zpráva pro podporu",
    send: "Odeslat",
    sending: "Odesílá se",
    failed: "Neodesláno",
    sendFailed: "Zprávu se nepodařilo odeslat. Zkuste to znovu.",
    request: "Žádost o platbu",
    anyAmount: "Libovolná částka",
    pay: "Zaplatit",
    requestStatuses: {
      requested: "Čeká na zaplacení",
      pending: "Odesílá se",
      paid: "Zaplaceno",
    },
    payTitle: "Zaplatit podpoře?",
    payDescription: (amount: string, fee: string) =>
      `Z peněženky odejde ${amount} podpoře. Poplatek nejvýš ${fee}.`,
    payFailed: "Platba se nepovedla.",
    paid: (sats: string) => `Zaplaceno ${sats} sat`,
  },

  shopPicture: {
    title: "Obrázek obchodu",
    description:
      "Zákazníci ho uvidí v peněžence, když vám platí. Nahraje se na veřejný server.",
    none: "Bez obrázku",
    choose: "Vybrat obrázek",
    change: "Změnit obrázek",
    remove: "Odebrat obrázek",
    cropHelp: "Posunutím obrázku vyberte výřez.",
    zoom: "Přiblížení",
    notAnImage: "Tento soubor nejde otevřít jako obrázek.",
    failed:
      "Obrázek se nepodařilo uložit. Zkontrolujte připojení a zkuste to znovu.",
  },

  recoverySeed: {
    description:
      "Záložní fráze je jediná záloha obchodu, jeho historie i peněženky. Uložte si ji do správce hesel, nebo ji zkopírujte na bezpečné místo.",
    warning: "Frázi nikomu neukazujte. Kdo ji zná, má přístup k obchodu.",
    show: "Zobrazit",
    hide: "Skrýt",
    copy: "Kopírovat",
    copied: "Fráze je zkopírovaná. Vložte ji na bezpečné místo.",
    copyFailed: "Frázi se nepodařilo zkopírovat.",
    save: "Uložit do hesel",
    saveRequested: "Uložení potvrďte v nabídce prohlížeče.",
    saveUnavailable:
      "Tento prohlížeč neumí uložit frázi do správce hesel. Zkopírujte ji.",
    saveFailed: "Uložení do správce hesel se nepovedlo.",
  },
};

export type Copy = typeof cs;
