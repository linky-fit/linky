import {
  encodeNpub,
  voiceSignals,
  type Pubkey,
  type AppMessageReceived,
  type InboxDelivery,
} from "@linky-fit/linkstr";
import {
  useAtomSet,
  useAtomValue,
  useLinkstrCommands,
} from "@linky-fit/linkstr-react";
import {
  createVoiceCalls,
  type CallView,
} from "@linky-fit/linky-core/lib/voiceCalls";
import { NO_WRITE } from "@linky-fit/linky-core/lib/storeWrite";
import { useSetStatus } from "@linky-fit/linky-core/react/shell";
import { useLatest } from "@linky-fit/linky-core/react/useLatest";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { blockListAtom } from "@linky-fit/linky-core/state/contacts/blockList";
import { contactsAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import {
  currentNsecAtom,
  currentPubkeyAtom,
} from "@linky-fit/linky-core/state/session/session";
import {
  createContactNameFormatter,
  isDeletedContact,
} from "@linky-fit/linky-core/utils/contactName";
import { normalizeNpubIdentifier } from "@linky-fit/linky-core/utils/nostrNpub";
import { formatShortNpub } from "@linky-fit/linky-core/utils/formatting";
import { Exit, Option } from "effect";
import { Atom } from "effect/reactivity";
import { useCallback, useEffect, useState } from "react";
import { kvSeededAtom } from "@linky-fit/linky-core/state/platform";
import {
  openVoiceMedia,
  voiceAvailable,
  type VoiceMode,
  type TurnServer,
} from "./media";

const modeKey = "linky.voice.mode";
export const voiceModeAtom = kvSeededAtom<VoiceMode>(
  (kv) => {
    const mode = kv.getItem(modeKey);
    return mode === "private" || mode === "direct" ? mode : "automatic";
  },
  (kv, mode) => kv.setItem(modeKey, mode),
);

export const customTurnAtom = Atom.keepAlive(
  Atom.make<TurnServer | null>(null),
);

export type Calls = ReturnType<typeof createVoiceCalls>;
export const dialerAtom = Atom.keepAlive(Atom.make<Calls | null>(null));

export function useCallContact() {
  const contacts = useAtomValue(contactsAtom);
  const blocked = useAtomValue(blockListAtom);
  const me = useAtomValue(currentPubkeyAtom);
  return (peer: Pubkey) => {
    if (me === peer || blocked.includes(peer)) return null;
    const npub = encodeNpub(peer);
    const contact = contacts.find(
      (c) =>
        normalizeNpubIdentifier(c.npub ?? "") === npub && !isDeletedContact(c),
    );
    if (!contact) return null;
    return (
      createContactNameFormatter(contacts)(contact) || formatShortNpub(npub)
    );
  };
}

export function useVoiceCalls(enabled: boolean) {
  const { t } = useTranslation();
  const setStatus = useSetStatus();
  const nsec = useAtomValue(currentNsecAtom);
  const mode = useAtomValue(voiceModeAtom);
  const custom = useAtomValue(customTurnAtom);
  const contact = useCallContact();
  const { sendAppMessage } = useLinkstrCommands();
  const [view, setView] = useState<CallView | null>(null);
  const setDialer = useAtomSet(dialerAtom);
  const ready = enabled && voiceAvailable() && !!nsec;
  const latest = useLatest({
    nsec,
    mode,
    custom,
    sendAppMessage,
    t,
    setStatus,
    contact,
    ready,
  });
  const [calls] = useState(() =>
    createVoiceCalls({
      open: (connected, failed) => {
        const { mode, custom, nsec } = latest.current;
        if (!nsec) throw new Error("Missing identity");
        return openVoiceMedia(mode, custom, nsec, connected, failed);
      },
      send: async (peer, signal) => {
        try {
          return Exit.isSuccess(
            await latest.current.sendAppMessage(
              voiceSignals.draft(peer, signal),
            ),
          );
        } catch {
          return false;
        }
      },
      changed: setView,
      ended: (reason) => latest.current.setStatus(latest.current.t(reason)),
    }),
  );
  const name = view && contact(view.peer);
  useEffect(() => {
    if (!ready) return;
    setDialer(calls);
    return () => {
      setDialer(null);
      calls.end();
    };
  }, [ready, calls, setDialer]);
  useEffect(() => {
    if (view && !name) calls.end();
  }, [view, name, calls]);
  const receive = useCallback(
    (event: AppMessageReceived, delivery: InboxDelivery) => {
      if (
        delivery === "live" &&
        latest.current.ready &&
        latest.current.contact(event.from)
      ) {
        const signal = voiceSignals.decode(event);
        if (Option.isSome(signal)) calls.receive(event.from, signal.value);
      }
      return NO_WRITE;
    },
    [calls, latest],
  );
  return { receive, dialog: view && name ? { name, calls, view } : null };
}
