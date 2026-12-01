import type { I18nKey } from "../i18n/index";
import type { ContactsGuideKey } from "../types/appTypes";

/** The screens walkthrough steps happen on, by the route names both apps use. */
export type ContactsGuideScreen =
  | "cash"
  | "chat"
  | "collaboration"
  | "contactEdit"
  | "contactNew"
  | "contactPay"
  | "contacts"
  | "listingNew"
  | "listings"
  | "profile"
  | "profileEdit"
  | "proxyPayments"
  | "settings"
  | "settingsMasterKeys"
  | "settingsSupport"
  | "topup"
  | "topupInvoice"
  | "wallet";

/** What a step highlights: the Vite app marks the element with this name in `data-testid` or `data-guide`, the Expo app registers it as a tour target. */
export type ContactsGuideTarget =
  | "beacon-switch"
  | "cash-intent"
  | "chat-input"
  | "chat-pay"
  | "chat-request"
  | "collaboration-cash"
  | "collaboration-listings"
  | "collaboration-proxy"
  | "contact-add-button"
  | "contact-card"
  | "contact-edit"
  | "contact-group"
  | "copy-seed"
  | "listing-add"
  | "listing-audience"
  | "listing-side"
  | "open-collaboration"
  | "open-master-keys"
  | "open-menu"
  | "open-support-linky"
  | "open-wallet"
  | "pay-step3"
  | "profile-edit"
  | "profile-ln-address"
  | "profile-qr"
  | "profile-qr-button"
  | "proxy-earn"
  | "proxy-scan"
  | "scan-contact-button"
  | "support-submit"
  | "topup-invoice-qr"
  | "topup-show-invoice"
  | "wallet-send"
  | "wallet-topup";

export interface ContactsGuideStepView {
  readonly bodyKey: I18nKey;
  readonly id: string;
  /** The screen the step happens on. */
  readonly route: ContactsGuideScreen;
  /** The step's screen shows the contact the walkthrough leads to. */
  readonly showsTarget: boolean;
  readonly target: ContactsGuideTarget;
  readonly titleKey: I18nKey;
}

const step = (
  id: string,
  target: ContactsGuideTarget,
  titleKey: I18nKey,
  bodyKey: I18nKey,
  route: ContactsGuideScreen,
  showsTarget = false,
): ContactsGuideStepView => ({
  bodyKey,
  id,
  route,
  showsTarget,
  target,
  titleKey,
});

/** Each walkthrough's steps, in order. */
export const CONTACTS_GUIDE_STEPS: Record<
  ContactsGuideKey,
  readonly ContactsGuideStepView[]
> = {
  add_contact: [
    step(
      "add_contact_1",
      "profile-qr-button",
      "guideAddContactStep1Title",
      "guideAddContactStep1Body",
      "contacts",
    ),
    step(
      "add_contact_2",
      "profile-qr",
      "guideAddContactStep2Title",
      "guideAddContactStep2Body",
      "profile",
    ),
    step(
      "add_contact_3",
      "contact-add-button",
      "guideAddContactStep3Title",
      "guideAddContactStep3Body",
      "contacts",
    ),
    step(
      "add_contact_4",
      "scan-contact-button",
      "guideAddContactStep4Title",
      "guideAddContactStep4Body",
      "contactNew",
    ),
  ],
  topup: [
    step(
      "topup_1",
      "open-wallet",
      "guideTopupStep1Title",
      "guideTopupStep1Body",
      "contacts",
    ),
    step(
      "topup_2",
      "wallet-topup",
      "guideTopupStep2Title",
      "guideTopupStep2Body",
      "wallet",
    ),
    step(
      "topup_3",
      "topup-show-invoice",
      "guideTopupStep3Title",
      "guideTopupStep3Body",
      "topup",
    ),
    step(
      "topup_4",
      "topup-invoice-qr",
      "guideTopupStep4Title",
      "guideTopupStep4Body",
      "topupInvoice",
    ),
    step(
      "topup_5",
      "chat-request",
      "guideTopupStep5Title",
      "guideTopupStep5Body",
      "chat",
      true,
    ),
  ],
  pay: [
    step(
      "pay_1",
      "contact-card",
      "guidePayStep1Title",
      "guidePayStep1Body",
      "contacts",
    ),
    step(
      "pay_2",
      "chat-pay",
      "guidePayStep2Title",
      "guidePayStep2Body",
      "chat",
      true,
    ),
    step(
      "pay_3",
      "pay-step3",
      "guidePayStep3Title",
      "guidePayStep3Body",
      "contactPay",
      true,
    ),
    step(
      "pay_4",
      "wallet-send",
      "guidePayStep4Title",
      "guidePayStep4Body",
      "wallet",
    ),
  ],
  message: [
    step(
      "message_1",
      "contact-card",
      "guideMessageStep1Title",
      "guideMessageStep1Body",
      "contacts",
    ),
    step(
      "message_2",
      "chat-input",
      "guideMessageStep2Title",
      "guideMessageStep2Body",
      "chat",
      true,
    ),
  ],
  backup_keys: [
    step(
      "backup_keys_1",
      "open-menu",
      "guideBackupKeysStep1Title",
      "guideBackupKeysStep1Body",
      "contacts",
    ),
    step(
      "backup_keys_2",
      "open-master-keys",
      "guideBackupKeysStep2Title",
      "guideBackupKeysStep2Body",
      "settings",
    ),
    step(
      "backup_keys_3",
      "copy-seed",
      "guideBackupKeysStep3Title",
      "guideBackupKeysStep3Body",
      "settingsMasterKeys",
    ),
  ],
  linky_name: [
    step(
      "linky_name_1",
      "profile-qr-button",
      "guideLinkyNameStep1Title",
      "guideLinkyNameStep1Body",
      "contacts",
    ),
    step(
      "linky_name_2",
      "profile-edit",
      "guideLinkyNameStep2Title",
      "guideLinkyNameStep2Body",
      "profile",
    ),
    step(
      "linky_name_3",
      "profile-ln-address",
      "guideLinkyNameStep3Title",
      "guideLinkyNameStep3Body",
      "profileEdit",
    ),
  ],
  groups: [
    step(
      "groups_1",
      "contact-card",
      "guideGroupsStep1Title",
      "guideGroupsStep1Body",
      "contacts",
    ),
    step(
      "groups_2",
      "contact-edit",
      "guideGroupsStep2Title",
      "guideGroupsStep2Body",
      "chat",
      true,
    ),
    step(
      "groups_3",
      "contact-group",
      "guideGroupsStep3Title",
      "guideGroupsStep3Body",
      "contactEdit",
      true,
    ),
    step(
      "groups_4",
      "chat-input",
      "guideGroupsStep4Title",
      "guideGroupsStep4Body",
      "chat",
      true,
    ),
  ],
  proxy_payment: [
    step(
      "proxy_payment_1",
      "open-collaboration",
      "guideProxyPaymentStep1Title",
      "guideProxyPaymentStep1Body",
      "contacts",
    ),
    step(
      "proxy_payment_2",
      "collaboration-proxy",
      "guideProxyPaymentStep2Title",
      "guideProxyPaymentStep2Body",
      "collaboration",
    ),
    step(
      "proxy_payment_3",
      "proxy-scan",
      "guideProxyPaymentStep3Title",
      "guideProxyPaymentStep3Body",
      "proxyPayments",
    ),
    step(
      "proxy_payment_4",
      "proxy-earn",
      "guideProxyPaymentStep4Title",
      "guideProxyPaymentStep4Body",
      "proxyPayments",
    ),
  ],
  listings: [
    step(
      "listings_1",
      "open-collaboration",
      "guideListingsStep1Title",
      "guideListingsStep1Body",
      "contacts",
    ),
    step(
      "listings_2",
      "collaboration-listings",
      "guideListingsStep2Title",
      "guideListingsStep2Body",
      "collaboration",
    ),
    step(
      "listings_3",
      "listing-add",
      "guideListingsStep3Title",
      "guideListingsStep3Body",
      "listings",
    ),
    step(
      "listings_4",
      "listing-side",
      "guideListingsStep4Title",
      "guideListingsStep4Body",
      "listingNew",
    ),
    step(
      "listings_5",
      "listing-audience",
      "guideListingsStep5Title",
      "guideListingsStep5Body",
      "listingNew",
    ),
  ],
  beacon: [
    step(
      "beacon_1",
      "open-collaboration",
      "guideBeaconStep1Title",
      "guideBeaconStep1Body",
      "contacts",
    ),
    step(
      "beacon_2",
      "collaboration-cash",
      "guideBeaconStep2Title",
      "guideBeaconStep2Body",
      "collaboration",
    ),
    step(
      "beacon_3",
      "beacon-switch",
      "guideBeaconStep3Title",
      "guideBeaconStep3Body",
      "cash",
    ),
    step(
      "beacon_4",
      "cash-intent",
      "guideBeaconStep4Title",
      "guideBeaconStep4Body",
      "cash",
    ),
  ],
  support: [
    step(
      "support_1",
      "open-menu",
      "guideBackupKeysStep1Title",
      "guideBackupKeysStep1Body",
      "contacts",
    ),
    step(
      "support_2",
      "open-support-linky",
      "guideSupportStep2Title",
      "guideSupportStep2Body",
      "settings",
    ),
    step(
      "support_3",
      "support-submit",
      "guideSupportStep3Title",
      "guideSupportStep3Body",
      "settingsSupport",
    ),
  ],
};

export interface ActiveContactsGuideStep {
  readonly idx: number;
  readonly step: ContactsGuideStepView | null;
  readonly total: number;
}

/** The walkthrough step `guide` points at, clamped to its steps. */
export const activeContactsGuideStep = (
  guide: { readonly step: number; readonly task: ContactsGuideKey } | null,
): ActiveContactsGuideStep | null => {
  if (!guide) return null;
  const steps = CONTACTS_GUIDE_STEPS[guide.task];
  const idx = Math.min(Math.max(guide.step, 0), Math.max(steps.length - 1, 0));
  return { idx, step: steps[idx] ?? null, total: steps.length };
};
