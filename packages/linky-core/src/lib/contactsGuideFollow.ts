import type { ContactId } from "@linky-fit/linksync";
import type { ContactsGuideState } from "../state/shell/guide";
import type { ContactsGuideKey } from "../types/appTypes";
export interface ContactsGuideVisit {
  readonly contactId: ContactId | null;
  readonly kind: string;
}
const ADVANCE = new Map(
  (
    "add_contact_1:contacts>profile=1 add_contact_2:profile>contacts=2 add_contact_3:contacts>contactNew=3 " +
    "topup_1:contacts>wallet=1 topup_2:wallet>topup=2 topup_3:topup>topupInvoice=3 " +
    "pay_1:contacts>chat=1 pay_2:chat>contactPay=2 message_1:contacts>chat=1 " +
    "linky_name_1:contacts>profile=1 linky_name_2:profile>profileEdit=2 " +
    "groups_1:contacts>chat=1 groups_2:chat>contactEdit=2 " +
    "proxy_payment_1:contacts>collaboration=1 beacon_1:contacts>collaboration=1 listings_1:contacts>collaboration=1 " +
    "proxy_payment_2:collaboration>proxyPayments=2 listings_2:collaboration>listings=2 listings_3:listings>listingNew=3 " +
    "beacon_2:collaboration>cash=2 backup_keys_1:contacts>settings=1 support_1:contacts>settings=1 " +
    "support_2:settings>settingsSupport=2 backup_keys_2:settings>settingsMasterKeys=2"
  )
    .split(" ")
    .map((e) => {
      const [id, rest] = e.split(":");
      const [pair, n] = rest!.split("=");
      const [from, to] = pair!.split(">");
      return [id!, [from!, to!, Number(n)] as const] as const;
    }),
);
const CONTACT_TASKS = new Set<ContactsGuideKey>(["groups", "message", "pay"]);
export const followContactsGuide = (i: {
  readonly beaconEnabled: boolean;
  readonly current: ContactsGuideVisit;
  readonly guide: ContactsGuideState;
  readonly prev: ContactsGuideVisit | null;
  readonly stepId: string;
  readonly taskDone: boolean;
}): { readonly step?: number | null; readonly targetContactId?: ContactId } => {
  const opened =
    CONTACT_TASKS.has(i.guide.task) &&
    i.prev?.kind === "contacts" &&
    i.current.kind === "chat"
      ? i.current.contactId
      : null;
  const adv = ADVANCE.get(i.stepId);
  const left = (k: string) => i.prev?.kind === k && i.current.kind !== k;
  const step =
    !i.guide.doneAtStart && i.taskDone
      ? null
      : adv
        ? i.prev?.kind === adv[0] && i.current.kind === adv[1]
          ? adv[2]
          : undefined
        : i.stepId === "add_contact_4" && left("contactNew")
          ? null
          : i.stepId === "groups_3" && left("contactEdit")
            ? 3
            : i.stepId === "beacon_3" && i.beaconEnabled && !i.guide.doneAtStart
              ? 3
              : undefined;
  return {
    ...(step === undefined ? {} : { step }),
    ...(opened ? { targetContactId: opened } : {}),
  };
};
export const contactsGuideDoneByTask = (f: {
  readonly cashuBalance: number;
  readonly hasBackedUpKeys: boolean;
  readonly hasLinkyName: boolean;
  readonly hasListings: boolean;
  readonly hasPaid: boolean;
  readonly hasSentMessage: boolean;
  readonly hasSupported: boolean;
}): Partial<Record<ContactsGuideKey, boolean>> => ({
  backup_keys: f.hasBackedUpKeys,
  linky_name: f.hasLinkyName,
  listings: f.hasListings,
  message: f.hasSentMessage,
  pay: f.hasPaid,
  support: f.hasSupported,
  topup: f.cashuBalance > 0,
});
