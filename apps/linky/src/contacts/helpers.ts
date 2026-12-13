import { encodeNpub, type Pubkey } from "@linky-fit/linkstr";
import { useAtomValue } from "@linky-fit/linkstr-react";
import type { ContactId } from "@linky-fit/linksync";
import type { ContactWithChatState } from "@linky-fit/linky-core/lib/chat";
import type * as RCon from "@linky-fit/linky-core/react/contacts";
import { usePushToast, useTranslation } from "@linky-fit/linky-core/react/misc";
import * as SCon from "@linky-fit/linky-core/state/contacts";
import { formatShortNpub } from "@linky-fit/linky-core/utils";
import * as Clipboard from "expo-clipboard";
import { useCallback, useEffect, useRef, useState } from "react";
import { Platform, Share } from "react-native";
import * as Nav from "../navigation/navigate";
export const useCopyText = (): ((value: string) => Promise<void>) => {
  const pushToast = usePushToast();
  const { t } = useTranslation();
  return useCallback(
    async (value: string) => {
      const ok = await Clipboard.setStringAsync(value).catch(() => false);
      pushToast(t(ok ? "copiedToClipboard" : "copyFailed"));
    },
    [pushToast, t],
  );
};
export const readClipboardText = (): Promise<string> =>
  Clipboard.getStringAsync().catch(() => "");
export const canShareText = (): boolean =>
  Platform.OS !== "web" || typeof globalThis.navigator?.share === "function";
const errField = (e: unknown, f: "message" | "name"): string => {
  const v: unknown =
    typeof e === "object" && e !== null && f in e ? Reflect.get(e, f) : "";
  return typeof v === "string" ? v : "";
};
export const useShareText = (): ((message: string) => Promise<void>) => {
  const pushToast = usePushToast();
  const { t } = useTranslation();
  return useCallback(
    async (message: string) => {
      try {
        await Share.share({ message });
      } catch (e) {
        if (
          errField(e, "name") !== "AbortError" &&
          !/cancel|abort|dismiss/i.test(errField(e, "message"))
        )
          pushToast(t("shareFailed"));
      }
    },
    [pushToast, t],
  );
};
export type SavedContact = ContactWithChatState;
const idOf = (c: { readonly id: ContactId }) => c.id;
export const useRouteContact = (kind: "contact" | "contactEdit") => {
  const contacts = useAtomValue(SCon.contactsAtom);
  const loaded = useAtomValue(SCon.contactsLoadedAtom);
  return Nav.useRouteItem(kind, "id", loaded ? contacts : null, idOf);
};
export const useContactsNavigate = (from: Nav.Route): RCon.ContactsNavigate => {
  const { openTab, push, replace } = Nav.useNavigate();
  const readCurrentRoute = Nav.useReadCurrentRoute();
  const salt = useAtomValue(Nav.deviceSaltAtom);
  return useCallback(
    (d) => {
      const top = readCurrentRoute()?.kind;
      const open =
        from.kind === "contacts" &&
        (top === "contactEdit" || top === "contactNew")
          ? replace
          : push;
      if (d.kind === "contacts" || d.kind === "profile") return openTab(d.kind);
      if (d.kind !== "contact") return open(d);
      if (
        from.kind === "contactEdit" &&
        Nav.paramId("contactEdit", "id", d.id, salt) === from.id
      )
        Nav.goBack(from);
      else if (from.kind === "contactEdit" || from.kind === "contactNew")
        replace(d);
      else open(d);
    },
    [from, openTab, push, readCurrentRoute, replace, salt],
  );
};
export const useNearbyCandidates = (
  pubkeys: ReadonlyArray<Pubkey>,
  searchNewContact: (
    query?: string,
    onProgress?: (r: RCon.ContactSearchResult) => void,
  ) => Promise<RCon.ContactSearchResult>,
): ReadonlyArray<RCon.ContactSearchCandidate> => {
  const [found, setFound] = useState<
    ReadonlyMap<string, RCon.ContactSearchCandidate>
  >(new Map());
  const requested = useRef(new Set<string>());
  useEffect(() => {
    for (const pk of pubkeys) {
      const npub = encodeNpub(pk);
      if (requested.current.has(npub)) continue;
      requested.current.add(npub);
      const show = (res: RCon.ContactSearchResult) => {
        const c =
          res.kind === "found"
            ? res.contacts.find((x) => x.npub === npub)
            : undefined;
        if (c)
          setFound((cur) =>
            new Map(cur).set(npub, {
              ...c,
              isExactMatch: false,
              query: formatShortNpub(npub),
            }),
          );
      };
      void searchNewContact(npub, show).then(show);
    }
  }, [pubkeys, searchNewContact]);
  return pubkeys.map((pk) => {
    const npub = encodeNpub(pk);
    return (
      found.get(npub) ?? {
        isExactMatch: false,
        lnAddress: "",
        name: "",
        npub,
        nip05: "",
        nip05Verified: false,
        pictureUrl: null,
        query: formatShortNpub(npub),
        usesLinky: false,
      }
    );
  });
};
