import type { CzkAmount } from "./money";

const czkText = (amount: CzkAmount): string =>
  new Intl.NumberFormat("cs-CZ", {
    minimumFractionDigits: amount % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(amount / 100);

/** Fixed Czech text for the support chat, whatever the app's language: the shop wants cash for this many crowns. */
export const cashRequestMessage = (
  shopName: string | null,
  amountCzk: CzkAmount,
): string =>
  `${shopName ?? "Podnik bez názvu"} má zájem o hotovost ve výši ${czkText(amountCzk)} Kč.`;
