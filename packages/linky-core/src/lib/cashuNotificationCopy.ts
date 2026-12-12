import { parseSharedListingMessage } from "@linky-fit/linkstr";
export type LangKey = "cs" | "de" | "pt" | "sk" | "en";
export const langKey = (l: string | null | undefined): LangKey => {
  const n = (l ?? "").trim().toLowerCase();
  for (const k of ["cs", "de", "pt", "sk"] as const)
    if (n.startsWith(k)) return k;
  return "en";
};
// money|img|listing|bank|activity|remNamed|remUnnamed|remManyFew|remManyOther|remBody|remManyBody
const RAW: Record<LangKey, string> = {
  cs: "Přijali jste peníze|Obrázek|Nabídka: {t}|Dorazily ti saty za bankovní platbu|Nová aktivita v Linky|Připraveno k odeslání: {n}|Platba je připravena k odeslání|Připraveno k odeslání: {c} platby|Připraveno k odeslání: {c} plateb|Otevřete aplikaci a odešlete platbu.|Otevřete aplikaci a odešlete platby.",
  de: "Du hast Geld erhalten|Bild|Angebot: {t}|Deine Sats für die Bankzahlung sind angekommen|Neue Aktivität in Linky|Bereit zum Senden: {n}|Zahlung bereit zum Senden|{c} Zahlungen bereit zum Senden|{c} Zahlungen bereit zum Senden|Öffne die App, um die Zahlung zu senden.|Öffne die App, um die Zahlungen zu senden.",
  pt: "Você recebeu dinheiro|Imagem|Anúncio: {t}|Seus sats pelo pagamento bancário chegaram|Nova atividade no Linky|Pronto para enviar: {n}|Pagamento pronto para enviar|{c} pagamentos prontos para enviar|{c} pagamentos prontos para enviar|Abra o app para enviar o pagamento.|Abra o app para enviar os pagamentos.",
  sk: "Prijali ste peniaze|Obrázok|Ponuka: {t}|Prišli vám saty za bankovú platbu|Nová aktivita v Linky|Pripravené na odoslanie: {n}|Platba je pripravená na odoslanie|Pripravené na odoslanie: {c} platby|Pripravené na odoslanie: {c} platieb|Otvorte aplikáciu a odošlite platbu.|Otvorte aplikáciu a odošlite platby.",
  en: "You received money|Image|Listing: {t}|Your sats for the bank payment have arrived|New activity in Linky|Ready to send {n}|Ready to send payment|Ready to send {c} payments|Ready to send {c} payments|Open the app to send the payment.|Open the app to send the payments.",
};
const row = (l: string | null | undefined) => RAW[langKey(l)].split("|");
export const getReceivedMoneyCopyForLanguage = (
  l: string | null | undefined,
): string => row(l)[0]!;
export const getChatAttachmentCopyForLanguage = (
  l: string | null | undefined,
  kind: "image" | "pdf",
): string => (kind === "pdf" ? "PDF" : row(l)[1]!);
export const getChatTextNotificationCopyForLanguage = (
  l: string | null | undefined,
  text: string,
): string => {
  const s = parseSharedListingMessage(text);
  return s ? s.note || row(l)[2]!.replace("{t}", s.shared.listing.title) : text;
};
export const getRecurringReminderCopyForLanguage = (
  l: string | null | undefined,
  notes: ReadonlyArray<string | null> | null,
): { title: string; body: string } => {
  const c = row(l);
  const n = notes?.length ?? 0;
  if (n > 1)
    return { title: c[n < 5 ? 7 : 8]!.replace("{c}", String(n)), body: c[10]! };
  return {
    title: notes?.[0] ? c[5]!.replace("{n}", notes[0]) : c[6]!,
    body: c[9]!,
  };
};
export const getBankPaymentReimbursementCopyForLanguage = (
  l: string | null | undefined,
): string => row(l)[3]!;
export const getNewActivityCopyForLanguage = (
  l: string | null | undefined,
): string => row(l)[4]!;
