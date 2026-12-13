import { getUnknownErrorMessage } from "@linky-fit/linky-core/utils";
import {
  type OpfsProbeIssue,
  safeSessionStorageSet,
} from "./browserStorage.web";
import * as P from "./platformShared";
const CUR = "linky.boot.diagnostics.current.v1";
const PREV = "linky.boot.diagnostics.previous.v1";
const timed = async <T>(op: () => Promise<T>, fb: T): Promise<T> => {
  let t: ReturnType<typeof globalThis.setTimeout> | null = null;
  try {
    return await Promise.race([
      op(),
      new Promise<T>((r) => (t = globalThis.setTimeout(() => r(fb), 1_000))),
    ]);
  } catch {
    return fb;
  } finally {
    if (t !== null) globalThis.clearTimeout(t);
  }
};
export const makeBootDiagnostics = (app: {
  commit: string;
  version: string;
}) => {
  const startedAtMs = Date.now();
  const events: Array<{
    at: string;
    elapsedMs: number;
    error: ReturnType<typeof ser> | null;
    kind: "error" | "stage";
    stage: string;
  }> = [];
  const snapshot = {
    app,
    currentStage: "module-init",
    events,
    startedAt: new Date(startedAtMs).toISOString(),
  };
  const ser = (error: unknown, source: string, stack: string | null) => ({
    componentStack: stack === null ? null : P.redactDiagnosticText(stack),
    message: P.redactDiagnosticText(
      getUnknownErrorMessage(error, "Unknown boot error"),
    ),
    name:
      error instanceof Error || error instanceof DOMException
        ? P.redactDiagnosticText(error.name)
        : null,
    source: P.redactDiagnosticText(source),
    stack:
      error instanceof Error && error.stack
        ? P.redactDiagnosticText(error.stack)
        : null,
  });
  const push = (
    kind: "stage" | "error",
    error: ReturnType<typeof ser> | null,
  ) => {
    events.push({
      at: new Date().toISOString(),
      elapsedMs: Math.max(0, Date.now() - startedAtMs),
      error,
      kind,
      stage: snapshot.currentStage,
    });
    if (events.length > 40) events.shift();
    safeSessionStorageSet(CUR, P.stringifyDiagnosticValue(snapshot));
  };
  const recordBootStage = (stage: string) => {
    snapshot.currentStage = P.redactDiagnosticText(stage);
    push("stage", null);
  };
  const recordBootError = (
    error: unknown,
    source: string,
    stack: string | null = null,
  ) => push("error", ser(error, source, stack));
  const collectBootDiagnostics = async () => {
    const [est, persisted, cacheNames, regs] = await Promise.all([
      navigator.storage?.estimate
        ? timed<StorageEstimate>(() => navigator.storage.estimate(), {})
        : Promise.resolve<StorageEstimate>({}),
      navigator.storage?.persisted
        ? timed(() => navigator.storage.persisted(), null)
        : null,
      typeof caches !== "undefined" ? timed(() => caches.keys(), null) : null,
      "serviceWorker" in navigator
        ? timed(() => navigator.serviceWorker.getRegistrations(), null)
        : null,
    ]);
    return {
      collectedAt: new Date().toISOString(),
      currentAttempt: snapshot,
      environment: P.collectBootEnvironment(),
      previousAttempt: P.readDiagnosticAttempt(PREV),
      storage: {
        cacheNames: cacheNames?.map(P.redactDiagnosticText) ?? null,
        persisted,
        quotaBytes: est.quota ?? null,
        serviceWorkers:
          regs?.map((r) => ({
            active: r.active?.state ?? null,
            installing: r.installing?.state ?? null,
            scope: P.redactDiagnosticText(r.scope),
            waiting: r.waiting?.state ?? null,
          })) ?? null,
        usageBytes: est.usage ?? null,
      },
    };
  };
  P.readDiagnosticAttempt(PREV);
  recordBootStage("module-loaded");
  return {
    recordBootStage,
    recordBootError,
    formatBootError: (error: unknown) => {
      const s = ser(error, "display", null);
      return [s.message, s.stack].filter(Boolean).join("\n\n");
    },
    getBootDiagnosticSnapshot: () => snapshot,
    collectBootDiagnostics,
    downloadBootDiagnostics: async () =>
      P.downloadDiagnosticJson(await collectBootDiagnostics()),
  };
};
type LangKey = "cs" | "de" | "pt" | "sk" | "en";
const pick = <T>(lang: string, t: Record<LangKey, T>): T => {
  const l = lang.toLowerCase();
  for (const k of ["cs", "de", "pt", "sk"] as const)
    if (l.startsWith(k)) return t[k];
  return t.en;
};
const BOOT_ERR: Record<
  LangKey,
  readonly [string, string, string, string, string, string, string]
> = {
  cs: [
    "Podrobnosti",
    "Stáhnout diagnostiku",
    "Vyčistit cache a načíst znovu",
    "Aplikace se zastavila ve fázi",
    "Pokračovat v dočasné relaci",
    "Lokální úložiště neodpovídá. Dočasná relace načte synchronizovaná data, ale nové změny se na tomto zařízení neuloží.",
    "Chyba při spuštění",
  ],
  de: [
    "Details",
    "Diagnose herunterladen",
    "Cache leeren und neu laden",
    "Die App wurde in dieser Phase angehalten",
    "Mit temporärer Sitzung fortfahren",
    "Der lokale Speicher antwortet nicht. Synchronisierte Daten werden geladen, neue Änderungen aber nicht auf diesem Gerät gespeichert.",
    "Startfehler",
  ],
  pt: [
    "Detalhes",
    "Baixar diagnóstico",
    "Limpar cache e recarregar",
    "O aplicativo parou na etapa",
    "Continuar em uma sessão temporária",
    "O armazenamento local não responde. Uma sessão temporária carrega os dados sincronizados, mas as novas alterações não ficam salvas neste aparelho.",
    "Erro ao iniciar",
  ],
  sk: [
    "Podrobnosti",
    "Stiahnuť diagnostiku",
    "Vyčistiť cache a načítať znova",
    "Aplikácia sa zastavila vo fáze",
    "Pokračovať v dočasnej relácii",
    "Lokálne úložisko neodpovedá. Dočasná relácia načíta synchronizované dáta, ale nové zmeny sa na tomto zariadení neuložia.",
    "Chyba pri spustení",
  ],
  en: [
    "Details",
    "Download diagnostics",
    "Clear cache and reload",
    "The app stopped at stage",
    "Continue with temporary session",
    "Local storage is not responding. Synced data will load, but new changes will not be saved on this device.",
    "Boot error",
  ],
};
export const bootErrorText = (lang: string) => {
  const [
    details,
    download,
    reload,
    stage,
    temporary,
    temporaryDescription,
    title,
  ] = pick(lang, BOOT_ERR);
  return {
    details,
    download,
    reload,
    stage,
    temporary,
    temporaryDescription,
    title,
  };
};
const EVOLU_BOOT: Record<
  LangKey,
  readonly [string, string, string, string, string]
> = {
  cs: [
    "Přesouváme vaše data",
    "Linky přesouvá vaše data do nového úložiště. U velkého účtu to může trvat několik minut. Nechte tuto obrazovku otevřenou.",
    "Linky je otevřené v jiné záložce",
    "Zavřete ostatní záložky s Linky a načtěte stránku znovu.",
    "Načíst znovu",
  ],
  de: [
    "Deine Daten werden umgezogen",
    "Linky zieht deine Daten in den neuen Speicher um. Bei einem großen Konto kann das einige Minuten dauern. Lass diesen Bildschirm geöffnet.",
    "Linky ist in einem anderen Tab geöffnet",
    "Schließe die anderen Tabs mit Linky und lade neu.",
    "Neu laden",
  ],
  pt: [
    "Movendo seus dados",
    "O Linky está movendo seus dados para o novo armazenamento. Em uma conta grande, isso pode levar alguns minutos. Mantenha esta tela aberta.",
    "O Linky está aberto em outra aba",
    "Feche as outras abas do Linky e recarregue.",
    "Recarregar",
  ],
  sk: [
    "Presúvame vaše dáta",
    "Linky presúva vaše dáta do nového úložiska. Pri veľkom účte to môže trvať niekoľko minút. Nechajte túto obrazovku otvorenú.",
    "Linky je otvorené v inej karte",
    "Zatvorte ostatné karty s Linky a načítajte stránku znova.",
    "Načítať znova",
  ],
  en: [
    "Moving your data",
    "Linky is moving your data to its new storage. On a large account this can take a few minutes. Keep this screen open.",
    "Linky is open in another tab",
    "Close Linky's other tabs and reload.",
    "Reload",
  ],
};
export const evoluBootText = (lang: string) => {
  const [movingTitle, movingDescription, tabsTitle, tabsDescription, reload] =
    pick(lang, EVOLU_BOOT);
  return { movingTitle, movingDescription, tabsTitle, tabsDescription, reload };
};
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
