import type { I18nKey } from "../i18n/index";
import type { ContactsGuideKey } from "../types/appTypes";
type Base = {
  [K in I18nKey]: K extends `guide${infer R}Title`
    ? `guide${R}Body` extends I18nKey
      ? `guide${R}`
      : never
    : never;
}[I18nKey];
const s = <R extends string>(
  task: ContactsGuideKey,
  defs: readonly (readonly [string, Base, R, boolean?])[],
): readonly {
  readonly bodyKey: I18nKey;
  readonly id: string;
  readonly route: R;
  readonly showsTarget: boolean;
  readonly target: string;
  readonly titleKey: I18nKey;
}[] =>
  defs.map(([target, b, route, showsTarget = false], i) => ({
    id: `${task}_${i + 1}`,
    target,
    titleKey: `${b}Title`,
    bodyKey: `${b}Body`,
    route,
    showsTarget,
  }));
export const CONTACTS_GUIDE_STEPS = {
  add_contact: s("add_contact", [
    ["profile-qr-button", "guideAddContactStep1", "contacts"],
    ["profile-qr", "guideAddContactStep2", "profile"],
    ["contact-add-button", "guideAddContactStep3", "contacts"],
    ["scan-contact-button", "guideAddContactStep4", "contactNew"],
  ] as const),
  topup: s("topup", [
    ["open-wallet", "guideTopupStep1", "contacts"],
    ["wallet-topup", "guideTopupStep2", "wallet"],
    ["topup-show-invoice", "guideTopupStep3", "topup"],
    ["topup-invoice-qr", "guideTopupStep4", "topupInvoice"],
    ["chat-request", "guideTopupStep5", "chat", true],
  ] as const),
  pay: s("pay", [
    ["contact-card", "guidePayStep1", "contacts"],
    ["chat-pay", "guidePayStep2", "chat", true],
    ["pay-step3", "guidePayStep3", "contactPay", true],
    ["wallet-send", "guidePayStep4", "wallet"],
  ] as const),
  message: s("message", [
    ["contact-card", "guideMessageStep1", "contacts"],
    ["chat-input", "guideMessageStep2", "chat", true],
  ] as const),
  backup_keys: s("backup_keys", [
    ["open-menu", "guideBackupKeysStep1", "contacts"],
    ["open-master-keys", "guideBackupKeysStep2", "settings"],
    ["copy-seed", "guideBackupKeysStep3", "settingsMasterKeys"],
  ] as const),
  linky_name: s("linky_name", [
    ["profile-qr-button", "guideLinkyNameStep1", "contacts"],
    ["profile-edit", "guideLinkyNameStep2", "profile"],
    ["profile-ln-address", "guideLinkyNameStep3", "profileEdit"],
  ] as const),
  groups: s("groups", [
    ["contact-card", "guideGroupsStep1", "contacts"],
    ["contact-edit", "guideGroupsStep2", "chat", true],
    ["contact-group", "guideGroupsStep3", "contactEdit", true],
    ["chat-input", "guideGroupsStep4", "chat", true],
  ] as const),
  proxy_payment: s("proxy_payment", [
    ["open-collaboration", "guideProxyPaymentStep1", "contacts"],
    ["collaboration-proxy", "guideProxyPaymentStep2", "collaboration"],
    ["proxy-scan", "guideProxyPaymentStep3", "proxyPayments"],
    ["proxy-earn", "guideProxyPaymentStep4", "proxyPayments"],
  ] as const),
  listings: s("listings", [
    ["open-collaboration", "guideListingsStep1", "contacts"],
    ["collaboration-listings", "guideListingsStep2", "collaboration"],
    ["listing-add", "guideListingsStep3", "listings"],
    ["listing-side", "guideListingsStep4", "listingNew"],
    ["listing-audience", "guideListingsStep5", "listingNew"],
  ] as const),
  beacon: s("beacon", [
    ["open-collaboration", "guideBeaconStep1", "contacts"],
    ["collaboration-cash", "guideBeaconStep2", "collaboration"],
    ["beacon-switch", "guideBeaconStep3", "cash"],
    ["cash-intent", "guideBeaconStep4", "cash"],
  ] as const),
  support: s("support", [
    ["open-menu", "guideBackupKeysStep1", "contacts"],
    ["open-support-linky", "guideSupportStep2", "settings"],
    ["support-submit", "guideSupportStep3", "settingsSupport"],
  ] as const),
};
export type ContactsGuideScreen =
  (typeof CONTACTS_GUIDE_STEPS)[ContactsGuideKey][number]["route"];
export const activeContactsGuideStep = (
  g: { readonly step: number; readonly task: ContactsGuideKey } | null,
) => {
  if (!g) return null;
  const list = CONTACTS_GUIDE_STEPS[g.task];
  const idx = Math.min(Math.max(g.step, 0), Math.max(list.length - 1, 0));
  return { idx, step: list[idx] ?? null, total: list.length };
};
