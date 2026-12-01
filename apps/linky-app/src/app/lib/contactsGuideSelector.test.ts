import { CONTACTS_GUIDE_STEPS } from "@linky-fit/linky-core/lib/contactsGuideSteps";
import { describe, expect, it } from "vitest";
import { contactsGuideSelector } from "./contactsGuideSelector";

/** The selectors the steps named before their targets became names. */
const ORIGINAL_SELECTORS: Record<string, string> = {
  add_contact_1: '[data-testid="profile-qr-button"]',
  add_contact_2: '[data-guide="profile-qr"]',
  add_contact_3: '[data-guide="contact-add-button"]',
  add_contact_4: '[data-guide="scan-contact-button"]',
  topup_1: '[data-testid="open-wallet"]',
  topup_2: '[data-guide="wallet-topup"]',
  topup_3: '[data-guide="topup-show-invoice"]',
  topup_4: '[data-testid="topup-invoice-qr"]',
  topup_5: '[data-guide="chat-request"]',
  pay_1: '[data-guide="contact-card"]',
  pay_2: '[data-guide="chat-pay"]',
  pay_3: '[data-guide="pay-step3"]',
  pay_4: '[data-guide="wallet-send"]',
  message_1: '[data-guide="contact-card"]',
  message_2: '[data-guide="chat-input"]',
  backup_keys_1: '[data-testid="open-menu"]',
  backup_keys_2: '[data-testid="open-master-keys"]',
  backup_keys_3: '[data-guide="copy-seed"]',
  linky_name_1: '[data-testid="profile-qr-button"]',
  linky_name_2: '[data-guide="profile-edit"]',
  linky_name_3: '[data-guide="profile-ln-address"]',
  groups_1: '[data-guide="contact-card"]',
  groups_2: '[data-guide="contact-edit"]',
  groups_3: '[data-guide="contact-group"]',
  groups_4: '[data-guide="chat-input"]',
  proxy_payment_1: '[data-testid="open-collaboration"]',
  proxy_payment_2: '[data-guide="collaboration-proxy"]',
  proxy_payment_3: '[data-guide="proxy-scan"]',
  proxy_payment_4: '[data-guide="proxy-earn"]',
  listings_1: '[data-testid="open-collaboration"]',
  listings_2: '[data-guide="collaboration-listings"]',
  listings_3: '[data-guide="listing-add"]',
  listings_4: '[data-guide="listing-side"]',
  listings_5: '[data-guide="listing-audience"]',
  beacon_1: '[data-testid="open-collaboration"]',
  beacon_2: '[data-guide="collaboration-cash"]',
  beacon_3: '[data-guide="beacon-switch"]',
  beacon_4: '[data-guide="cash-intent"]',
  support_1: '[data-testid="open-menu"]',
  support_2: '[data-testid="open-support-linky"]',
  support_3: '[data-guide="support-submit"]',
};

describe("contactsGuideSelector", () => {
  it("selects every step's target as the steps did by selector", () => {
    const selectors = Object.fromEntries(
      Object.values(CONTACTS_GUIDE_STEPS)
        .flat()
        .map((step) => [step.id, contactsGuideSelector(step.target)]),
    );
    expect(selectors).toEqual(ORIGINAL_SELECTORS);
  });
});
