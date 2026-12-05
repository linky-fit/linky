import type { ContactsGuideTarget } from "@linky-fit/linky-core/lib/contactsGuideSteps";

/** Targets this app marks with `data-testid`; every other one carries `data-guide`. */
const TEST_ID_TARGETS: ReadonlySet<ContactsGuideTarget> = new Set([
  "open-collaboration",
  "open-master-keys",
  "open-menu",
  "open-support-linky",
  "open-wallet",
  "profile-qr-button",
  "topup-invoice-qr",
]);

/** The DOM selector of a walkthrough step's target. */
export const contactsGuideSelector = (target: ContactsGuideTarget): string =>
  TEST_ID_TARGETS.has(target)
    ? `[data-testid="${target}"]`
    : `[data-guide="${target}"]`;
