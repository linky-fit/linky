import type { OpfsProbeIssue } from "./evoluWebStorage.web";

/** The boot error screen's copy; boot shows it before the app knows its language. */
export const bootErrorText = (browserLanguage: string) => {
  const language = browserLanguage.toLowerCase();
  if (language.startsWith("cs")) {
    return {
      details: "Podrobnosti",
      download: "Stáhnout diagnostiku",
      reload: "Vyčistit cache a načíst znovu",
      stage: "Aplikace se zastavila ve fázi",
      temporary: "Pokračovat v dočasné relaci",
      temporaryDescription:
        "Lokální úložiště neodpovídá. Dočasná relace načte synchronizovaná data, ale nové změny se na tomto zařízení neuloží.",
      title: "Chyba při spuštění",
    };
  }
  if (language.startsWith("de")) {
    return {
      details: "Details",
      download: "Diagnose herunterladen",
      reload: "Cache leeren und neu laden",
      stage: "Die App wurde in dieser Phase angehalten",
      temporary: "Mit temporärer Sitzung fortfahren",
      temporaryDescription:
        "Der lokale Speicher antwortet nicht. Synchronisierte Daten werden geladen, neue Änderungen aber nicht auf diesem Gerät gespeichert.",
      title: "Startfehler",
    };
  }
  if (language.startsWith("pt")) {
    return {
      details: "Detalhes",
      download: "Baixar diagnóstico",
      reload: "Limpar cache e recarregar",
      stage: "O aplicativo parou na etapa",
      temporary: "Continuar em uma sessão temporária",
      temporaryDescription:
        "O armazenamento local não responde. Uma sessão temporária carrega os dados sincronizados, mas as novas alterações não ficam salvas neste aparelho.",
      title: "Erro ao iniciar",
    };
  }
  if (language.startsWith("sk")) {
    return {
      details: "Podrobnosti",
      download: "Stiahnuť diagnostiku",
      reload: "Vyčistiť cache a načítať znova",
      stage: "Aplikácia sa zastavila vo fáze",
      temporary: "Pokračovať v dočasnej relácii",
      temporaryDescription:
        "Lokálne úložisko neodpovedá. Dočasná relácia načíta synchronizované dáta, ale nové zmeny sa na tomto zariadení neuložia.",
      title: "Chyba pri spustení",
    };
  }
  return {
    details: "Details",
    download: "Download diagnostics",
    reload: "Clear cache and reload",
    stage: "The app stopped at stage",
    temporary: "Continue with temporary session",
    temporaryDescription:
      "Local storage is not responding. Synced data will load, but new changes will not be saved on this device.",
    title: "Boot error",
  };
};

/** The copy of the boot screens about the local database: moving Evolu 7 data in, or another tab holding it. */
export const evoluBootText = (browserLanguage: string) => {
  const language = browserLanguage.toLowerCase();
  if (language.startsWith("cs"))
    return {
      movingTitle: "Přesouváme vaše data",
      movingDescription:
        "Linky přesouvá vaše data do nového úložiště. U velkého účtu to může trvat několik minut. Nechte tuto obrazovku otevřenou.",
      tabsTitle: "Linky je otevřené v jiné záložce",
      tabsDescription:
        "Zavřete ostatní záložky s Linky a načtěte stránku znovu.",
      reload: "Načíst znovu",
    };
  if (language.startsWith("de"))
    return {
      movingTitle: "Deine Daten werden umgezogen",
      movingDescription:
        "Linky zieht deine Daten in den neuen Speicher um. Bei einem großen Konto kann das einige Minuten dauern. Lass diesen Bildschirm geöffnet.",
      tabsTitle: "Linky ist in einem anderen Tab geöffnet",
      tabsDescription: "Schließe die anderen Tabs mit Linky und lade neu.",
      reload: "Neu laden",
    };
  if (language.startsWith("pt"))
    return {
      movingTitle: "Movendo seus dados",
      movingDescription:
        "O Linky está movendo seus dados para o novo armazenamento. Em uma conta grande, isso pode levar alguns minutos. Mantenha esta tela aberta.",
      tabsTitle: "O Linky está aberto em outra aba",
      tabsDescription: "Feche as outras abas do Linky e recarregue.",
      reload: "Recarregar",
    };
  if (language.startsWith("sk"))
    return {
      movingTitle: "Presúvame vaše dáta",
      movingDescription:
        "Linky presúva vaše dáta do nového úložiska. Pri veľkom účte to môže trvať niekoľko minút. Nechajte túto obrazovku otvorenú.",
      tabsTitle: "Linky je otvorené v inej karte",
      tabsDescription:
        "Zatvorte ostatné karty s Linky a načítajte stránku znova.",
      reload: "Načítať znova",
    };
  return {
    movingTitle: "Moving your data",
    movingDescription:
      "Linky is moving your data to its new storage. On a large account this can take a few minutes. Keep this screen open.",
    tabsTitle: "Linky is open in another tab",
    tabsDescription: "Close Linky's other tabs and reload.",
    reload: "Reload",
  };
};

/** The temporary session offer's copy, for a device storage that is unavailable or does not answer. */
export const temporarySessionText = (
  issue: OpfsProbeIssue,
  browserLanguage: string,
) => {
  const isCzech = browserLanguage.toLowerCase().startsWith("cs");
  return {
    title:
      issue === "unavailable"
        ? isCzech
          ? "Úložiště zařízení není dostupné"
          : "Device storage is unavailable"
        : isCzech
          ? "Načítání trvá déle než obvykle"
          : "Loading is taking longer than usual",
    description:
      issue === "unavailable"
        ? isCzech
          ? "Tento prohlížeč nemůže na tomto zařízení ukládat data aplikace (typické pro anonymní režim). Můžete pokračovat v dočasné relaci — synchronizovaná data se načtou, ale na tomto zařízení se nic neuloží."
          : "This browser can't save app data on this device (typical for private browsing). You can continue with a temporary session — your synced data will still load, but nothing will be saved on this device."
        : isCzech
          ? "Úložiště zařízení zatím neodpovídá. Můžete počkat, nebo pokračovat v dočasné relaci — synchronizovaná data se načtou, ale na tomto zařízení se nic neuloží."
          : "This device's storage isn't responding yet. You can keep waiting, or continue with a temporary session — your synced data will still load, but nothing will be saved on this device.",
    action: isCzech
      ? "Pokračovat v dočasné relaci"
      : "Continue with temporary session",
  };
};
