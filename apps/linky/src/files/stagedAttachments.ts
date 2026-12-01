import { RegistryContext, useAtomValue } from "@linky-fit/linkstr-react";
import { getChatAttachmentRejection } from "@linky-fit/linky-core/lib/privateImageUpload";
import { useSetStatus } from "@linky-fit/linky-core/react/shell";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { currentPubkeyAtom } from "@linky-fit/linky-core/state/session/session";
import { Option } from "effect";
import { Atom } from "effect/reactivity";
import { useCallback, useContext, useMemo } from "react";
import { releaseStagedFile } from "../platform/pickedFiles";
import type { StagedFile } from "../platform/stagedFile";

type ByChat = Readonly<Record<string, ReadonlyArray<StagedFile>>>;

interface OwnedStaged {
  readonly owner: string | null;
  readonly byChat: ByChat;
}

/** Each conversation's picked, unsent files, by chat id; another identity starts with none. */
const stagedAttachmentsAtom = Atom.keepAlive(
  Atom.writable(
    (get): OwnedStaged => {
      const owner = get(currentPubkeyAtom);
      const current = Option.getOrNull(get.self<OwnedStaged>());
      return current?.owner === owner ? current : { owner, byChat: {} };
    },
    (ctx, byChat: ByChat) =>
      ctx.setSelf({ owner: ctx.get(currentPubkeyAtom), byChat }),
  ),
);

const none: ReadonlyArray<StagedFile> = [];

/**
 * The files staged in conversation `chatId`: kept while the user moves
 * around, refused with the reason as the status when the Vite app refuses
 * them, and released (the picker's copy deleted) when removed or sent.
 */
export const useStagedAttachments = (chatId: string) => {
  const { t } = useTranslation();
  const setStatus = useSetStatus();
  const registry = useContext(RegistryContext);
  const files = useAtomValue(stagedAttachmentsAtom).byChat[chatId] ?? none;
  // Read at call time: a send removes its files one by one before the next render.
  const update = useCallback(
    (
      change: (files: ReadonlyArray<StagedFile>) => ReadonlyArray<StagedFile>,
    ) => {
      const { byChat } = registry.get(stagedAttachmentsAtom);
      registry.set(
        stagedAttachmentsAtom,
        Object.fromEntries(
          Object.entries({
            ...byChat,
            [chatId]: change(byChat[chatId] ?? none),
          }).filter(([, list]) => list.length > 0),
        ),
      );
    },
    [chatId, registry],
  );
  const add = useCallback(
    (picked: ReadonlyArray<StagedFile>) => {
      const accepted = picked.filter((file) => {
        const rejection = getChatAttachmentRejection(file);
        if (rejection === null) return true;
        setStatus(t(rejection));
        releaseStagedFile(file);
        return false;
      });
      if (accepted.length > 0) update((current) => [...current, ...accepted]);
    },
    [setStatus, t, update],
  );
  const remove = useCallback(
    (file: StagedFile) => {
      releaseStagedFile(file);
      update((current) => current.filter((candidate) => candidate !== file));
    },
    [update],
  );
  return useMemo(() => ({ files, add, remove }), [add, files, remove]);
};
