import { useAtomValue } from "@linky-fit/linkstr-react";
import { useRecurringPaymentOrders } from "@linky-fit/linky-core/react/wallet/useRecurringPaymentOrders";
import { contactsAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import { currentNsecAtom } from "@linky-fit/linky-core/state/session/session";
import { useEffect } from "react";
import { localStorageKv } from "../platform/browserStorage.web";
import { storePushContactNamesOf } from "../platform/pushContactNamesStorage.web";
import { storeRecurringReminderNotes } from "../platform/recurringReminderNotes.web";
import { useDeferredOnlineReady } from "../platform/useDeferredOnlineReady.web";
import { usePushRegistrationLifecycle } from "../platform/usePushRegistrationLifecycle.web";
import { useLinkshuCommands } from "../wallet/useLinkshuCommands";
import { useRecurringReminderSync } from "./useRecurringReminderSync";
import { loadWebPush } from "./webPush.web";

/**
 * Web Push for the signed-in session, as the Vite app runs it: registration
 * and its revalidation, the reminder times, the contact names the service
 * worker titles notifications with.
 */
export function PushSync() {
  const currentNsec = useAtomValue(currentNsecAtom);
  const contacts = useAtomValue(contactsAtom);

  usePushRegistrationLifecycle({
    currentNsec,
    enabled: useDeferredOnlineReady(),
    isNative: false,
    loadPush: loadWebPush,
  });
  useRecurringReminderSync({
    currentNsec,
    enabled: useLinkshuCommands() !== null,
    kv: localStorageKv,
    loadPush: loadWebPush,
    orders: useRecurringPaymentOrders(),
    storeReminderNotes: storeRecurringReminderNotes,
  });
  useEffect(() => {
    void storePushContactNamesOf(contacts);
  }, [contacts]);

  return null;
}
