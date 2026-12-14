import { useRecordPublications } from "@linky-fit/linky-core/react/messages/useMessagePublications";
import { GroupMessageReceived } from "@linky-fit/linkstr";
import { storeGroupMessage } from "@linky-fit/linky-core/lib/groupConversations";
import { groupMessagesRepositoryAtom } from "@linky-fit/linky-core/state/session/store";
import { useAtomSuspense, useAtomValue } from "@linky-fit/linkstr-react";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { chatWritesAtom } from "@linky-fit/linky-core/state/messages/chatWrites";
import { currentPubkeyAtom } from "@linky-fit/linky-core/state/session/session";
import { Schema } from "effect";
import { Directory, File, Paths } from "expo-file-system";
import { useEffect } from "react";
import { iosAppGroup } from "../push/notificationContextFile.native";
import type { Recipient } from "./recipients";
import { SentShare } from "./sent";

const failed = () =>
  reportAppLog({
    tag: "sharing.importFailed",
    summary: "Could not save a sent share in chat",
    payload: {},
  });

// Own relay echoes only confirm existing rows. The extension cannot write Evolu.
export function IncomingShare({
  recipients,
}: {
  recipients: readonly Recipient[];
}) {
  const record = useRecordPublications();
  const owner = useAtomValue(currentPubkeyAtom);
  const groups = useAtomSuspense(groupMessagesRepositoryAtom).value;
  const writes = useAtomSuspense(chatWritesAtom).value;
  useEffect(() => {
    const group = Paths.appleSharedContainers[iosAppGroup];
    if (!group || !owner) return;
    const directory = new Directory(group, "linky.sent");
    if (!directory.exists) return;
    for (const file of directory.list()) {
      if (!(file instanceof File) || !file.name.endsWith(".json")) continue;
      try {
        const sent = Schema.decodeUnknownSync(SentShare)(file.textSync());
        if (sent.owner !== owner) continue;
        const { to } = sent;
        const contact = recipients.find((person) => person.pubkey === to);
        const written =
          typeof to !== "string"
            ? storeGroupMessage(
                groups,
                new GroupMessageReceived({
                  from: owner,
                  members: [...to, owner].sort(),
                  messageId: sent.rumorId,
                  text: sent.content,
                  subject: null,
                  sentAt: sent.sentAt,
                }),
              )
            : contact &&
              writes.storeMessage({
                contactId: contact.contactId,
                direction: "out",
                pubkey: owner,
                content: sent.content,
                createdAtSec: sent.sentAt,
                status: "sent",
                clientId: sent.clientId,
                rumorId: sent.rumorId,
                wrapId: `pending:${sent.clientId}`,
              })?.written;
        if (!written) {
          if (contact) failed();
          continue;
        }
        void written
          .then((result) => {
            if (!result.ok || result.forNow) {
              failed();
              return;
            }
            if (sent.publications) record(sent.publications);
            if (file.exists) file.delete();
          })
          .catch(failed);
      } catch {
        failed();
      }
    }
  }, [owner, recipients, writes, groups, record]);
  return null;
}
