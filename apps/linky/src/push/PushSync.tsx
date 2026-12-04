import { useAtomValue } from "@linky-fit/linkstr-react";
import { useRecurringPaymentOrders } from "@linky-fit/linky-core/react/wallet/useRecurringPaymentOrders";
import { contactsAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import { currentNsecAtom } from "@linky-fit/linky-core/state/session/session";
import { useEffect } from "react";
import { storePushContactNamesOf } from "../platform/pushContactNamesStorage.web";
import { useDeferredOnlineReady } from "../platform/useDeferredOnlineReady.web";
import { usePushRegistrationLifecycle } from "../platform/usePushRegistrationLifecycle.web";
import { useRecurringReminderSync } from "../platform/useRecurringReminderSync.web";
import { useLinkshuCommands } from "../wallet/useLinkshuCommands";
import { loadWebPush } from "./webPush.web";
import { listenToServiceWorker } from "./workerMessages.web";

/**
 * Web Push for the signed-in session, as the Vite app runs it: registration
 * and its revalidation, the reminder times, the contact names the service
 * worker titles notifications with, and what the worker tells the page.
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
    loadPush: loadWebPush,
    orders: useRecurringPaymentOrders(),
  });
  useEffect(() => {
    void storePushContactNamesOf(contacts);
  }, [contacts]);
  useEffect(listenToServiceWorker, []);

  return null;
}
