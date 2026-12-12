import type { I18nKey } from "../i18n/index";
import type { ContactsGuideKey } from "../types/appTypes";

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

type ContactsGuideTarget =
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

interface ContactsGuideStepView {
  readonly bodyKey: I18nKey;
  readonly id: string;
  readonly route: ContactsGuideScreen;
  readonly showsTarget: boolean;
  readonly target: ContactsGuideTarget;
  readonly titleKey: I18nKey;
}

type GuideStepBase = {
  [K in I18nKey]: K extends `guide${infer Rest}Title`
    ? `guide${Rest}Body` extends I18nKey
      ? `guide${Rest}`
      : never
    : never;
}[I18nKey];

type StepDef = readonly [
  target: ContactsGuideTarget,
  base: GuideStepBase,
  route: ContactsGuideScreen,
  showsTarget?: boolean,
];

const steps = (
  task: ContactsGuideKey,
  defs: readonly StepDef[],
): readonly ContactsGuideStepView[] =>
  defs.map(([target, base, route, showsTarget = false], i) => ({
    id: `${task}_${i + 1}`,
    target,
    titleKey: `${base}Title`,
    bodyKey: `${base}Body`,
    route,
    showsTarget,
  }));

export const CONTACTS_GUIDE_STEPS: Record<
  ContactsGuideKey,
  readonly ContactsGuideStepView[]
> = {
  add_contact: steps("add_contact", [
    ["profile-qr-button", "guideAddContactStep1", "contacts"],
    ["profile-qr", "guideAddContactStep2", "profile"],
    ["contact-add-button", "guideAddContactStep3", "contacts"],
    ["scan-contact-button", "guideAddContactStep4", "contactNew"],
  ]),
  topup: steps("topup", [
    ["open-wallet", "guideTopupStep1", "contacts"],
    ["wallet-topup", "guideTopupStep2", "wallet"],
    ["topup-show-invoice", "guideTopupStep3", "topup"],
    ["topup-invoice-qr", "guideTopupStep4", "topupInvoice"],
    ["chat-request", "guideTopupStep5", "chat", true],
  ]),
  pay: steps("pay", [
    ["contact-card", "guidePayStep1", "contacts"],
    ["chat-pay", "guidePayStep2", "chat", true],
    ["pay-step3", "guidePayStep3", "contactPay", true],
    ["wallet-send", "guidePayStep4", "wallet"],
  ]),
  message: steps("message", [
    ["contact-card", "guideMessageStep1", "contacts"],
    ["chat-input", "guideMessageStep2", "chat", true],
  ]),
  backup_keys: steps("backup_keys", [
    ["open-menu", "guideBackupKeysStep1", "contacts"],
    ["open-master-keys", "guideBackupKeysStep2", "settings"],
    ["copy-seed", "guideBackupKeysStep3", "settingsMasterKeys"],
  ]),
  linky_name: steps("linky_name", [
    ["profile-qr-button", "guideLinkyNameStep1", "contacts"],
    ["profile-edit", "guideLinkyNameStep2", "profile"],
    ["profile-ln-address", "guideLinkyNameStep3", "profileEdit"],
  ]),
  groups: steps("groups", [
    ["contact-card", "guideGroupsStep1", "contacts"],
    ["contact-edit", "guideGroupsStep2", "chat", true],
    ["contact-group", "guideGroupsStep3", "contactEdit", true],
    ["chat-input", "guideGroupsStep4", "chat", true],
  ]),
  proxy_payment: steps("proxy_payment", [
    ["open-collaboration", "guideProxyPaymentStep1", "contacts"],
    ["collaboration-proxy", "guideProxyPaymentStep2", "collaboration"],
    ["proxy-scan", "guideProxyPaymentStep3", "proxyPayments"],
    ["proxy-earn", "guideProxyPaymentStep4", "proxyPayments"],
  ]),
  listings: steps("listings", [
    ["open-collaboration", "guideListingsStep1", "contacts"],
    ["collaboration-listings", "guideListingsStep2", "collaboration"],
    ["listing-add", "guideListingsStep3", "listings"],
    ["listing-side", "guideListingsStep4", "listingNew"],
    ["listing-audience", "guideListingsStep5", "listingNew"],
  ]),
  beacon: steps("beacon", [
    ["open-collaboration", "guideBeaconStep1", "contacts"],
    ["collaboration-cash", "guideBeaconStep2", "collaboration"],
    ["beacon-switch", "guideBeaconStep3", "cash"],
    ["cash-intent", "guideBeaconStep4", "cash"],
  ]),
  support: steps("support", [
    ["open-menu", "guideBackupKeysStep1", "contacts"],
    ["open-support-linky", "guideSupportStep2", "settings"],
    ["support-submit", "guideSupportStep3", "settingsSupport"],
  ]),
};

export const activeContactsGuideStep = (
  guide: { readonly step: number; readonly task: ContactsGuideKey } | null,
): {
  readonly idx: number;
  readonly step: ContactsGuideStepView | null;
  readonly total: number;
} | null => {
  if (!guide) return null;
  const list = CONTACTS_GUIDE_STEPS[guide.task];
  const idx = Math.min(Math.max(guide.step, 0), Math.max(list.length - 1, 0));
  return { idx, step: list[idx] ?? null, total: list.length };
};
