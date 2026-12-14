import { useAtomValue } from "@linky-fit/linkstr-react";
import { normalizeNpubIdentifier } from "@linky-fit/linky-core/utils/nostrNpub";
import { useCallback } from "react";
import { deviceSaltAtom } from "../navigation/deviceSalt";
import { paramId, type RouteOf } from "../navigation/routes";

/** The conversation a contact's own pages go back to; null for a contact without an npub, which has none. */
export const useContactConversation = () => {
  const salt = useAtomValue(deviceSaltAtom);
  return useCallback(
    (contact: {
      readonly id: string;
      readonly npub?: string | null | undefined;
    }): RouteOf<"chat"> | null =>
      normalizeNpubIdentifier(contact.npub ?? "")
        ? { kind: "chat", id: paramId("chat", "id", contact.id, salt) }
        : null,
    [salt],
  );
};
