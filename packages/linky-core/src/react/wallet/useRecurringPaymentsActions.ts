import { createId } from "@linky-fit/linksync";
import { useAtomValue } from "@linky-fit/linkstr-react";
import * as RP from "@linky-fit/recurring-payment";
import { reportAppLog } from "../../inspector/appLog";
import * as S from "../../lib/recurringPaymentStore";
import { pickRecurringRail, recurringRecipient } from "../../lib/recurringRail";
import { runWrite } from "../../lib/storeWrite";
import { contactsAtom } from "../../state/contacts/readModel";
import { defaultMintAtom } from "../../state/wallet/defaultMint";
import { payWithCashuEnabledAtom as cashuOnA } from "../../state/wallet/prefs";
import * as Rec from "../../state/wallet/recurring";
import { normalizeMintUrl } from "../../utils/mint";
import { nowSeconds } from "../../utils/time";
import { useRegistry } from "../helpers";
import { usePushToast } from "../shell";
import { useRecurringPaymentsRepository } from "../useLinksync";
import { useTranslation } from "../useTranslation";

export type { RecurringPaymentInput } from "../../lib/recurringPaymentStore";
export const useRecurringMintUrl = (mainMintUrl: string) =>
  normalizeMintUrl(useAtomValue(defaultMintAtom) ?? mainMintUrl);
type O = RP.RecurringPaymentOrder;
type In = S.RecurringPaymentInput;
type P = Parameters<typeof reportAppLog>[0]["payload"];
const delArm = Rec.recurringDeleteArm;
const schedA = Rec.recurringSchedulerAtom;
const rLog = (id: string, tag: string, s: string, p: P = null, c?: string) => {
  const b = { recurringPayment: id };
  const links = c ? { ...b, contact: c } : b;
  reportAppLog({ tag: `recurring.${tag}`, summary: s, links, payload: p });
};
export const useRecurringPaymentsActions = (mainMintUrl: string) => {
  const pendingDeleteId = useAtomValue(delArm.valueAtom);
  const reg = useRegistry();
  const mintUrl = useRecurringMintUrl(mainMintUrl);
  const toast = usePushToast();
  const { t } = useTranslation();
  const repo = useRecurringPaymentsRepository();
  const fail = (err: string): false => {
    console.warn("[linky][recurring] write failed", err);
    toast(t("recurringSaveFailed"));
    return false;
  };
  const contact = (id: string) =>
    reg.get(contactsAtom).find((c) => c.id === id);
  const noRec = (): false => (toast(t("recurringRecipientUnavailable")), false);
  return {
    pendingRecurringPaymentDeleteId: pendingDeleteId,
    createRecurringPayment: async (i: In) => {
      const cid = S.readContactId(i.contactId);
      if (!cid) return false;
      const rail = pickRecurringRail(contact(cid), reg.get(cashuOnA));
      if (!rail) return noRec();
      const id = createId<"RecurringPayment">();
      const pr = { runCount: 0, nextDueAtSec: i.firstDueAtSec };
      const progress = RP.recurringProgressColumn(pr);
      const b = { id, createdAtSec: nowSeconds(), mintUrl, rail, progress };
      const row = { ...b, ...S.recurringPaymentColumns(i, cid) };
      const out = await runWrite(repo.insert(row));
      if (!out.ok) return fail(out.error);
      const { amount, firstDueAtSec, interval, note } = i;
      const pl = { amount, firstDueAtSec, interval, note, mintUrl, rail };
      rLog(id, "created", "recurring payment created", pl, i.contactId);
      return true;
    },
    updateRecurringPayment: async (o: O, i: In) => {
      const cid = S.readContactId(i.contactId);
      if (!cid) return false;
      if (!recurringRecipient(contact(cid), o.rail)) return noRec();
      const upd = S.recurringPaymentUpdate(RP.editPatch(o, i.firstDueAtSec));
      const row = { note: null, ...S.recurringPaymentColumns(i, cid), ...upd };
      const out = await runWrite(repo.update(o.id, row));
      if (!out.ok) return fail(out.error);
      const { amount, firstDueAtSec, interval, note } = i;
      const { interval: iv, nextDueAtSec } = o.schedule;
      const { amount: oa, contactId: oc } = o;
      const previous = {
        amount: oa,
        contactId: oc,
        interval: iv,
        nextDueAtSec,
      };
      const pl = { amount, firstDueAtSec, interval, note, previous };
      rLog(o.id, "updated", "recurring payment edited", pl, i.contactId);
      return true;
    },
    setRecurringPaymentPaused: async (o: O, paused: boolean) => {
      const now = nowSeconds();
      const p = paused ? RP.pausePatch(now) : RP.resumePatch(o, now);
      const u = repo.update(o.id, S.recurringPaymentUpdate(p));
      const out = await runWrite(u);
      if (!out.ok) return void fail(out.error);
      const st = paused ? "paused" : "resumed";
      rLog(o.id, st, `recurring payment ${st}`);
    },
    requestDeleteRecurringPayment: async (o: O) => {
      const arm = reg.get(delArm.commandsAtom);
      if (pendingDeleteId !== o.id) return (arm.arm(o.id), false);
      const out = await runWrite(repo.remove(o.id));
      arm.disarm();
      if (!out.ok) return fail(out.error);
      rLog(o.id, "deleted", "recurring payment deleted");
      void reg.get(schedA)?.read().runNow();
      return true;
    },
  };
};
