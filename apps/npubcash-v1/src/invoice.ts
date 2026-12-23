import { decode as decodeInvoice } from "light-bolt11-decoder";

const DEFAULT_INVOICE_EXPIRY_SECONDS = 3600;

export function readInvoice(invoice: string) {
  try {
    const { sections } = decodeInvoice(invoice);
    const valueOf = (name: string) => {
      const section = sections.find((candidate) => candidate.name === name);
      return section && "value" in section ? section.value : undefined;
    };
    const timestamp = Number(valueOf("timestamp"));
    const expiry = Number(valueOf("expiry") ?? DEFAULT_INVOICE_EXPIRY_SECONDS);
    const amountMsat = Number(valueOf("amount"));
    if (!Number.isSafeInteger(timestamp) || !Number.isSafeInteger(expiry)) {
      return null;
    }
    return {
      expiresAtMs: (timestamp + expiry) * 1000,
      amountSat: Number.isSafeInteger(amountMsat)
        ? Math.ceil(amountMsat / 1000)
        : null,
    };
  } catch {
    return null;
  }
}
