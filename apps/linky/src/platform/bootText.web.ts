import type { OpfsProbeIssue } from "./evoluWebStorage.web";

const pick = <T>(
  lang: string,
  t: Record<"cs" | "de" | "pt" | "sk" | "en", T>,
): T => {
  const l = lang.toLowerCase();
  if (l.startsWith("cs")) return t.cs;
  if (l.startsWith("de")) return t.de;
  if (l.startsWith("pt")) return t.pt;
  if (l.startsWith("sk")) return t.sk;
  return t.en;
};

export const bootErrorText = (lang: string) =>
  pick(lang, {
    cs: {
      details: "Podrobnosti",
      download: "Stáhnout diagnostiku",
      reload: "Vyčistit cache a načíst znovu",
      stage: "Aplikace se zastavila ve fázi",
      temporary: "Pokračovat v dočasné relaci",
      temporaryDescription:
        "Lokální úložiště neodpovídá. Dočasná relace načte synchronizovaná data, ale nové změny se na tomto zařízení neuloží.",
      title: "Chyba při spuštění",
    },
    de: {
      details: "Details",
      download: "Diagnose herunterladen",
      reload: "Cache leeren und neu laden",
      stage: "Die App wurde in dieser Phase angehalten",
      temporary: "Mit temporärer Sitzung fortfahren",
      temporaryDescription:
        "Der lokale Speicher antwortet nicht. Synchronisierte Daten werden geladen, neue Änderungen aber nicht auf diesem Gerät gespeichert.",
      title: "Startfehler",
    },
    pt: {
      details: "Detalhes",
      download: "Baixar diagnóstico",
      reload: "Limpar cache e recarregar",
      stage: "O aplicativo parou na etapa",
      temporary: "Continuar em uma sessão temporária",
      temporaryDescription:
        "O armazenamento local não responde. Uma sessão temporária carrega os dados sincronizados, mas as novas alterações não ficam salvas neste aparelho.",
      title: "Erro ao iniciar",
    },
    sk: {
      details: "Podrobnosti",
      download: "Stiahnuť diagnostiku",
      reload: "Vyčistiť cache a načítať znova",
      stage: "Aplikácia sa zastavila vo fáze",
      temporary: "Pokračovať v dočasnej relácii",
      temporaryDescription:
        "Lokálne úložisko neodpovedá. Dočasná relácia načíta synchronizované dáta, ale nové zmeny sa na tomto zariadení neuložia.",
      title: "Chyba pri spustení",
    },
    en: {
      details: "Details",
      download: "Download diagnostics",
      reload: "Clear cache and reload",
      stage: "The app stopped at stage",
      temporary: "Continue with temporary session",
      temporaryDescription:
        "Local storage is not responding. Synced data will load, but new changes will not be saved on this device.",
      title: "Boot error",
    },
  });

export const evoluBootText = (lang: string) =>
  pick(lang, {
    cs: {
      movingTitle: "Přesouváme vaše data",
      movingDescription:
        "Linky přesouvá vaše data do nového úložiště. U velkého účtu to může trvat několik minut. Nechte tuto obrazovku otevřenou.",
      tabsTitle: "Linky je otevřené v jiné záložce",
      tabsDescription:
        "Zavřete ostatní záložky s Linky a načtěte stránku znovu.",
      reload: "Načíst znovu",
    },
    de: {
      movingTitle: "Deine Daten werden umgezogen",
      movingDescription:
        "Linky zieht deine Daten in den neuen Speicher um. Bei einem großen Konto kann das einige Minuten dauern. Lass diesen Bildschirm geöffnet.",
      tabsTitle: "Linky ist in einem anderen Tab geöffnet",
      tabsDescription: "Schließe die anderen Tabs mit Linky und lade neu.",
      reload: "Neu laden",
    },
    pt: {
      movingTitle: "Movendo seus dados",
      movingDescription:
        "O Linky está movendo seus dados para o novo armazenamento. Em uma conta grande, isso pode levar alguns minutos. Mantenha esta tela aberta.",
      tabsTitle: "O Linky está aberto em outra aba",
      tabsDescription: "Feche as outras abas do Linky e recarregue.",
      reload: "Recarregar",
    },
    sk: {
      movingTitle: "Presúvame vaše dáta",
      movingDescription:
        "Linky presúva vaše dáta do nového úložiska. Pri veľkom účte to môže trvať niekoľko minút. Nechajte túto obrazovku otvorenú.",
      tabsTitle: "Linky je otvorené v inej karte",
      tabsDescription:
        "Zatvorte ostatné karty s Linky a načítajte stránku znova.",
      reload: "Načítať znova",
    },
    en: {
      movingTitle: "Moving your data",
      movingDescription:
        "Linky is moving your data to its new storage. On a large account this can take a few minutes. Keep this screen open.",
      tabsTitle: "Linky is open in another tab",
      tabsDescription: "Close Linky's other tabs and reload.",
      reload: "Reload",
    },
  });

export const temporarySessionText = (issue: OpfsProbeIssue, lang: string) => {
  const cs = lang.toLowerCase().startsWith("cs");
  const u = issue === "unavailable";
  return {
    title: u
      ? cs
        ? "Úložiště zařízení není dostupné"
        : "Device storage is unavailable"
      : cs
        ? "Načítání trvá déle než obvykle"
        : "Loading is taking longer than usual",
    description: u
      ? cs
        ? "Tento prohlížeč nemůže na tomto zařízení ukládat data aplikace (typické pro anonymní režim). Můžete pokračovat v dočasné relaci — synchronizovaná data se načtou, ale na tomto zařízení se nic neuloží."
        : "This browser can't save app data on this device (typical for private browsing). You can continue with a temporary session — your synced data will still load, but nothing will be saved on this device."
      : cs
        ? "Úložiště zařízení zatím neodpovídá. Můžete počkat, nebo pokračovat v dočasné relaci — synchronizovaná data se načtou, ale na tomto zařízení se nic neuloží."
        : "This device's storage isn't responding yet. You can keep waiting, or continue with a temporary session — your synced data will still load, but nothing will be saved on this device.",
    action: cs
      ? "Pokračovat v dočasné relaci"
      : "Continue with temporary session",
  };
};
