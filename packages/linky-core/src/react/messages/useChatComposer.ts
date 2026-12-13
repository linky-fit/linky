import { useAtom, useAtomSet } from "@linky-fit/linkstr-react";
import type React from "react";
import { useCallback } from "react";
import type { Translate } from "../../i18n/index";
import { chatMessagePlainText } from "../../lib/chatMessageDisplay";
import * as Img from "../../lib/privateImageMessage";
import { chatDraftsAtom, withChatEntry } from "../../state/messages/chat";

type SetS = React.SetStateAction<string>;
export const useChatDraft = (id: string): [string, React.Dispatch<SetS>] => {
  const [ds, set] = useAtom(chatDraftsAtom);
  const setD = useCallback(
    (n: SetS) =>
      set((c) =>
        withChatEntry(id, typeof n === "function" ? n(c[id] ?? "") : n)(c),
      ),
    [id, set],
  );
  return [ds[id] ?? "", setD];
};
export const useSetChatDraftOf = () => {
  const set = useAtomSet(chatDraftsAtom);
  return (id: string, d: string) => set(withChatEntry(id, d));
};
export const chatMessageCopyText = (s: string, t: Translate): string => {
  const img = Img.parsePrivateImageMessage(s);
  return img ? Img.privateImagePreviewText(t, img) : chatMessagePlainText(s);
};
