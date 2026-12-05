// removal gate in linky-core/src/react/migrations/AGENTS.md
import { useAtomSuspense, useAtomValue } from "@linky-fit/linkstr-react";
import { useConversationArchiveMigration } from "@linky-fit/linky-core/react/migrations/useConversationArchiveMigration";
import { useLegacyLocalMessagesImport } from "@linky-fit/linky-core/react/migrations/useLegacyLocalMessagesImport";
import { useOfflinePaymentQueueDrain } from "@linky-fit/linky-core/react/migrations/useOfflinePaymentQueueDrain";
import { useUnknownSenderOverlayMigration } from "@linky-fit/linky-core/react/migrations/useUnknownSenderOverlayMigration";
import {
  useAccountHydrated,
  useContactsRepository,
  useUnknownSendersRepository,
} from "@linky-fit/linky-core/react/useLinksync";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  contactRowsAtom,
  conversationRowsAtom,
} from "@linky-fit/linky-core/state/contacts/readModel";
import { chatWritesAtom } from "@linky-fit/linky-core/state/messages/chatWrites";
import {
  localMessagesAtom,
  messageRowsAtom,
} from "@linky-fit/linky-core/state/messages/readModel";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { appOwnerIdAtom } from "@linky-fit/linky-core/state/session/store";
import { withTabLock } from "../platform/tabLock";

/**
 * The one-time upgrades of what older releases of the Vite app left on this
 * origin, run once the account is hydrated as the Vite app runs them: archives
 * copied onto contacts, the unknown-sender overlay and the pre-Evolu message
 * stores imported, and the offline payment queue dropped.
 */
export function MigrationsSync() {
  const { kv } = useAtomValue(platformAtom);
  const { t } = useTranslation();
  const hydrated = useAccountHydrated();
  const appOwnerId = useAtomSuspense(appOwnerIdAtom).value;
  const chatWrites = useAtomSuspense(chatWritesAtom).value;
  useConversationArchiveMigration({
    contactRows: useAtomValue(contactRowsAtom),
    contactsRepository: useContactsRepository(),
    conversationRows: useAtomValue(conversationRowsAtom),
    hydrated,
  });
  useUnknownSenderOverlayMigration({
    appOwnerId,
    hydrated,
    kv,
    unknownSenders: useUnknownSendersRepository(),
  });
  useLegacyLocalMessagesImport({
    chatWrites,
    hydrated,
    kv,
    loadedMessageRows: useAtomValue(messageRowsAtom),
    nostrMessagesLocal: useAtomValue(localMessagesAtom),
  });
  useOfflinePaymentQueueDrain({
    appOwnerId,
    failedNotice: `${t("payFailed")}: ${t("payNetworkError")}`,
    hydrated,
    kv,
    updateLocalNostrMessage: chatWrites.updateLocalNostrMessage,
    withTabLock,
  });
  return null;
}
