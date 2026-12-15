import { parseSharedListingMessage } from "@linky-fit/linkstr";

export const getReceivedMoneyCopyForLanguage = (
  language: string | null | undefined,
): string => {
  const normalized = (language ?? "").trim().toLowerCase();
  if (normalized.startsWith("cs")) {
    return "Někdo vám poslal platbu";
  }
  if (normalized.startsWith("de")) {
    return "Jemand hat dir eine Zahlung gesendet";
  }
  if (normalized.startsWith("pt")) {
    return "Alguém enviou um pagamento para você";
  }
  if (normalized.startsWith("sk")) {
    return "Niekto vám poslal platbu";
  }
  return "Someone sent you a payment";
};

export const getChatAttachmentCopyForLanguage = (
  language: string | null | undefined,
  kind: "image" | "pdf",
): string => {
  const normalized = (language ?? "").trim().toLowerCase();
  if (normalized.startsWith("cs")) {
    return kind === "pdf" ? "PDF" : "Obrázek";
  }
  if (normalized.startsWith("de")) {
    return kind === "pdf" ? "PDF" : "Bild";
  }
  if (normalized.startsWith("pt")) {
    return kind === "pdf" ? "PDF" : "Imagem";
  }
  if (normalized.startsWith("sk")) {
    return kind === "pdf" ? "PDF" : "Obrázok";
  }
  return kind === "pdf" ? "PDF" : "Image";
};

const chatListingCopyFor = (language: string | null | undefined): string => {
  const normalized = (language ?? "").trim().toLowerCase();
  if (normalized.startsWith("cs")) return "Nabídka: {title}";
  if (normalized.startsWith("de")) return "Angebot: {title}";
  if (normalized.startsWith("pt")) return "Anúncio: {title}";
  if (normalized.startsWith("sk")) return "Ponuka: {title}";
  return "Listing: {title}";
};

/** A chat text as a notification shows it: a shared listing's note, else `Listing: <title>`, else the text. */
export const getChatTextNotificationCopyForLanguage = (
  language: string | null | undefined,
  text: string,
): string => {
  const sharedListing = parseSharedListingMessage(text);
  if (sharedListing === null) return text;
  return (
    sharedListing.note ||
    chatListingCopyFor(language).replace(
      "{title}",
      sharedListing.shared.listing.title,
    )
  );
};

interface RecurringReminderCopy {
  named: (note: string) => string;
  unnamed: string;
  several: (count: number) => string;
  body: string;
  severalBody: string;
}

const RECURRING_REMINDER_COPY = {
  cs: {
    named: (note) => `Připraveno k odeslání: ${note}`,
    unnamed: "Platba je připravena k odeslání",
    several: (count) =>
      `Připraveno k odeslání: ${count} ${count < 5 ? "platby" : "plateb"}`,
    body: "Otevřete aplikaci a odešlete platbu.",
    severalBody: "Otevřete aplikaci a odešlete platby.",
  },
  de: {
    named: (note) => `Bereit zum Senden: ${note}`,
    unnamed: "Zahlung bereit zum Senden",
    several: (count) => `${count} Zahlungen bereit zum Senden`,
    body: "Öffne die App, um die Zahlung zu senden.",
    severalBody: "Öffne die App, um die Zahlungen zu senden.",
  },
  pt: {
    named: (note) => `Pronto para enviar: ${note}`,
    unnamed: "Pagamento pronto para enviar",
    several: (count) => `${count} pagamentos prontos para enviar`,
    body: "Abra o app para enviar o pagamento.",
    severalBody: "Abra o app para enviar os pagamentos.",
  },
  sk: {
    named: (note) => `Pripravené na odoslanie: ${note}`,
    unnamed: "Platba je pripravená na odoslanie",
    several: (count) =>
      `Pripravené na odoslanie: ${count} ${count < 5 ? "platby" : "platieb"}`,
    body: "Otvorte aplikáciu a odošlite platbu.",
    severalBody: "Otvorte aplikáciu a odošlite platby.",
  },
  en: {
    named: (note) => `Ready to send ${note}`,
    unnamed: "Ready to send payment",
    several: (count) => `Ready to send ${count} payments`,
    body: "Open the app to send the payment.",
    severalBody: "Open the app to send the payments.",
  },
} satisfies Record<string, RecurringReminderCopy>;

const reminderCopyFor = (
  language: string | null | undefined,
): RecurringReminderCopy => {
  const normalized = (language ?? "").trim().toLowerCase();
  if (normalized.startsWith("cs")) return RECURRING_REMINDER_COPY.cs;
  if (normalized.startsWith("de")) return RECURRING_REMINDER_COPY.de;
  if (normalized.startsWith("pt")) return RECURRING_REMINDER_COPY.pt;
  if (normalized.startsWith("sk")) return RECURRING_REMINDER_COPY.sk;
  return RECURRING_REMINDER_COPY.en;
};

/** The nudge for the payments due at one reminder time, named by their notes when this device stored them. */
export const getRecurringReminderCopyForLanguage = (
  language: string | null | undefined,
  notes: ReadonlyArray<string | null> | null,
): { title: string; body: string } => {
  const copy = reminderCopyFor(language);
  const count = notes?.length ?? 0;
  if (count > 1) return { title: copy.several(count), body: copy.severalBody };
  const note = notes?.[0];
  return { title: note ? copy.named(note) : copy.unnamed, body: copy.body };
};

export const getBankPaymentReimbursementCopyForLanguage = (
  language: string | null | undefined,
): string => {
  const normalized = (language ?? "").trim().toLowerCase();
  if (normalized.startsWith("cs")) {
    return "Dorazily ti saty za bankovní platbu";
  }
  if (normalized.startsWith("de")) {
    return "Deine Sats für die Bankzahlung sind angekommen";
  }
  if (normalized.startsWith("pt")) {
    return "Seus sats pelo pagamento bancário chegaram";
  }
  if (normalized.startsWith("sk")) {
    return "Prišli vám saty za bankovú platbu";
  }
  return "Your sats for the bank payment have arrived";
};

/** The body of a notification about a pushed wrap the device could not read. */
export const getNewActivityCopyForLanguage = (
  language: string | null | undefined,
): string => {
  const normalized = (language ?? "").trim().toLowerCase();
  if (normalized.startsWith("cs") || normalized.startsWith("sk"))
    return "Nová aktivita v Linky";
  if (normalized.startsWith("de")) return "Neue Aktivität in Linky";
  if (normalized.startsWith("pt")) return "Nova atividade no Linky";
  return "New activity in Linky";
};
