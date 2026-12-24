import {
  useAtom,
  useAtomSuspense,
  useAtomValue,
} from "@linky-fit/linkstr-react";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { getChatAttachmentRejection } from "@linky-fit/linky-core/lib/privateImageUpload";
import { useSendChatMessage } from "@linky-fit/linky-core/react/messages/useSendChatMessage";
import { usePushToast, useSetStatus } from "@linky-fit/linky-core/react/shell";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { chatSendBusyAtom } from "@linky-fit/linky-core/state/messages/chat";
import { chatWritesAtom } from "@linky-fit/linky-core/state/messages/chatWrites";
import { currentPubkeyAtom } from "@linky-fit/linky-core/state/session/session";
import { formatShortNpub } from "@linky-fit/linky-core/utils/formatting";
import { normalizeSearchText } from "@linky-fit/linky-core/utils/searchText";
import {
  AttachmentTray,
  Avatar,
  Button,
  ListRow,
  Sheet,
  Stack,
  Text,
  TextField,
} from "@linky-fit/ui";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { uploadStagedFile } from "../files/privateFileUpload";
import { useNavigate } from "../navigation/navigate";
import { releaseStagedFile, staged } from "../platform/pickedFiles.native";
import { sharing, type Share } from "./native.native";
import type { Recipient } from "./recipients";

interface Props {
  readonly recipients: readonly Recipient[];
  readonly suggestions: boolean;
}

export function IncomingShare({ recipients, suggestions }: Props) {
  const [share, setShare] = useState<Share | null>(null);
  const { t } = useTranslation();
  const toast = usePushToast();
  const { push } = useNavigate();
  const receive = useEffectEvent((next: Share) => {
    if (!next.text && !next.files.length) {
      const person = recipients.find(({ id }) => id === next.target);
      if (person && suggestions) push({ kind: "chat", id: person.contactId });
      return;
    }
    reportAppLog({
      tag: "sharing.received",
      summary: "Received a system share",
      payload: { files: next.files.length, direct: next.target !== null },
    });
    setShare(next);
  });
  const failed = useEffectEvent(() => toast(t("shareFailed")));
  useEffect(() => {
    let stopped = false;
    const take = () => {
      void sharing
        .takeShare()
        .then((next) => {
          if (!next) return;
          if (stopped) {
            for (const file of next.files) releaseStagedFile(staged(file));
            return;
          }
          receive(next);
        })
        .catch(() => {
          if (!stopped) failed();
        });
    };
    if (share) return;
    const listener = sharing.addListener("onShare", take);
    take();
    return () => {
      stopped = true;
      listener.remove();
    };
  }, [share]);
  return share ? (
    <Preview
      recipients={recipients}
      share={share}
      close={() => setShare(null)}
      suggestions={suggestions}
    />
  ) : null;
}

function Preview({
  recipients,
  share,
  close,
  suggestions,
}: Props & { readonly share: Share; readonly close: () => void }) {
  const { t } = useTranslation();
  const { push } = useNavigate();
  const [query, setQuery] = useState("");
  const [target, setTarget] = useState(suggestions ? share.target : null);
  const contact = recipients.find((person) => person.id === target);
  const [text, setText] = useState(share.text);
  const [original] = useState(() => share.files.map(staged));
  const [files, setFiles] = useState(original);
  useEffect(() => () => original.forEach(releaseStagedFile), [original]);
  const [sending, setSending] = useState(false);
  const running = useRef(false);
  const [busy, setBusy] = useAtom(chatSendBusyAtom);
  const currentPubkey = useAtomValue(currentPubkeyAtom);
  const writes = useAtomSuspense(chatWritesAtom).value;
  const send = useSendChatMessage({
    appendLocalNostrMessage: writes.appendLocalNostrMessage,
    updateLocalNostrMessage: writes.updateLocalNostrMessage,
    attachedListing: null,
    clearAttachedListing: () => {},
    chatDraft: text,
    chatSendIsBusy: busy,
    currentPubkey,
    route: { kind: "chat" },
    replyContext: null,
    readReplyContext: () => null,
    setReplyContext: () => {},
    selectedContact: contact
      ? { id: contact.contactId, npub: contact.npub }
      : null,
    setChatDraft: setText,
    setChatSendIsBusy: setBusy,
    setStatus: useSetStatus(),
    t,
    takeBackMessage: writes.takeBackMessage,
    triggerChatScrollToBottom: () => {},
    privateImages: {
      rejectionOf: getChatAttachmentRejection,
      upload: uploadStagedFile,
    },
  });
  const submit = async () => {
    if (!contact || running.current || busy) return;
    running.current = true;
    setSending(true);
    try {
      for (const file of files) {
        if ((await send({ imageFile: file, clearDraft: false })) === "failed")
          return;
        setFiles((current) => current.filter((item) => item !== file));
      }
      if (text.trim() && (await send()) === "failed") return;
      close();
      push({ kind: "chat", id: contact.contactId });
    } finally {
      running.current = false;
      setSending(false);
    }
  };
  const search = normalizeSearchText(query);
  const visible = recipients.filter(({ name, npub }) =>
    normalizeSearchText(name + " " + npub).includes(search),
  );
  return (
    <Sheet
      open
      title={t("share")}
      onOpenChange={(open) => {
        if (!open && !running.current) close();
      }}
    >
      <Stack gap="$md">
        {contact ? (
          <ListRow
            title={contact.name}
            description={formatShortNpub(contact.npub)}
            leading={<Avatar name={contact.name} />}
            disabled={sending}
            onPress={() => setTarget(null)}
          />
        ) : null}
        {files.length > 0 ? (
          <AttachmentTray
            accessibilityLabel={t("chatAttachments")}
            items={files.map(({ id, name, previewUri }) => ({
              id,
              name,
              previewUri: previewUri ?? undefined,
            }))}
            removeLabel={(item) => t("chatAttachmentRemove") + " " + item.name}
            onRemove={(id) => setFiles(files.filter((file) => file.id !== id))}
            disabled={sending}
          />
        ) : null}
        <TextField
          label={t("chatPlaceholder")}
          placeholder={t("chatPlaceholder")}
          hideLabel
          multiline
          value={text}
          onChangeText={setText}
          disabled={sending}
          maxHeight={140}
        />
        {contact ? (
          <Button
            disabled={busy || sending || (!text.trim() && files.length === 0)}
            onPress={() => void submit()}
          >
            {t("send")}
          </Button>
        ) : (
          <>
            <TextField
              label={t("contactsSearchPlaceholder")}
              hideLabel
              placeholder={t("contactsSearchPlaceholder")}
              value={query}
              onChangeText={setQuery}
            />
            {visible.length === 0 ? (
              <Text>
                {t(query ? "contactSearchNoResult" : "noContactsYet")}
              </Text>
            ) : null}
            {visible.map((person) => (
              <ListRow
                key={person.id}
                title={person.name}
                description={formatShortNpub(person.npub)}
                leading={<Avatar name={person.name} />}
                onPress={() => setTarget(person.id)}
              />
            ))}
          </>
        )}
        <Button variant="secondary" disabled={sending} onPress={close}>
          {t("cancel")}
        </Button>
      </Stack>
    </Sheet>
  );
}
