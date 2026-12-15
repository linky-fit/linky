import { useCallPreferences } from "./preferences";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import {
  encodeNpub,
  identityFromNsec,
  voiceWake,
  voiceSignals,
  type Pubkey,
  type VoiceCallId,
  type WrapId,
  type AppMessageReceived,
  type InboxDelivery,
} from "@linky-fit/linkstr";
import {
  useAtomSet,
  useAtomValue,
  useLinkstrCommands,
} from "@linky-fit/linkstr-react";
import { createVoiceCalls } from "@linky-fit/linky-core/lib/voiceCalls";
import { NO_WRITE } from "@linky-fit/linky-core/lib/storeWrite";
import { useSetStatus } from "@linky-fit/linky-core/react/shell";
import { useLatest } from "@linky-fit/linky-core/react/useLatest";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { blockListAtom } from "@linky-fit/linky-core/state/contacts/blockList";
import {
  contactsAtom,
  contactsLoadedAtom,
} from "@linky-fit/linky-core/state/contacts/readModel";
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
import { useEffect, useState } from "react";
import { kvSeededAtom } from "@linky-fit/linky-core/state/platform";
import {
  openVoiceMedia,
  modeKey,
  readVoiceMode,
  voiceAvailable,
  type VoiceMode,
} from "./media";

import { pushServerUrl } from "../platform/config";
import { postJson } from "../push/pushServer";
import {
  useCallSession,
  useBackgroundCall,
  showSystemCall,
  hasSystemCall,
} from "./system";

export const voiceModeAtom = kvSeededAtom<VoiceMode>(
  readVoiceMode,
  (kv, mode) => kv.setItem(modeKey, mode),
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
  const loaded = useAtomValue(contactsLoadedAtom);
  const contact = useCallContact();
  const { sendAppMessage } = useLinkstrCommands();
  const active = useCallSession();
  const setDialer = useAtomSet(dialerAtom);
  const background = useBackgroundCall();
  const prefs = useCallPreferences();
  const ready =
    !!prefs?.enabled && !background && enabled && voiceAvailable() && !!nsec;
  const latest = useLatest({
    nsec,
    mode,
    sendAppMessage,
    t,
    setStatus,
    contact,
    ready,
    accept: prefs?.accept,
  });
  const [{ calls, receive }] = useState(() => {
    let dialing: VoiceCallId | null = null;
    const controller = createVoiceCalls({
      open: (connected, failed, interrupted) => {
        const { mode, nsec } = latest.current;
        if (!nsec) throw new Error("Missing identity");
        return openVoiceMedia(mode, nsec, connected, failed, interrupted);
      },
      send: async (peer, signal) => {
        try {
          const { nsec, sendAppMessage } = latest.current;
          const wake = (wrapId: WrapId) => {
            if (!nsec || dialing !== signal.callId) return;
            const identity = identityFromNsec(nsec);
            if (!identity) return;
            const { key } = voiceWake(identity.secretKey, peer, peer);
            void postJson(pushServerUrl + "/call", {
              key,
              callId: signal.callId,
              expiresAt: signal.expiresAt,
              wrapId,
            })
              .then(
                (response) => (response.ok ? undefined : response.status),
                () => 0,
              )
              .then((status) => {
                if (status !== undefined)
                  reportAppLog({
                    tag: "voice.call",
                    summary: "Voice call · wake request failed",
                    links: { call: signal.callId },
                    payload: { status },
                  });
              });
          };
          const result = await sendAppMessage(
            voiceSignals.draft(peer, signal),
            signal.type === "invite" ? wake : undefined,
          );
          return Exit.isSuccess(result);
        } catch {
          return false;
        }
      },
      changed(next) {
        dialing =
          next?.phase === "calling" || next?.phase === "ringing"
            ? next.callId
            : null;
        showSystemCall(
          next ? { view: next, calls: controller } : null,
          next ? (latest.current.contact(next.peer) ?? "Linky") : "",
        );
      },
      ended: (reason) => latest.current.setStatus(latest.current.t(reason)),
    });
    return {
      calls: controller,
      receive(event: AppMessageReceived, delivery: InboxDelivery) {
        if (latest.current.ready && latest.current.contact(event.from)) {
          const signal = voiceSignals.decode(event);
          if (
            Option.isSome(signal) &&
            (signal.value.type !== "invite" ||
              (latest.current.accept &&
                delivery === "live" &&
                !hasSystemCall()))
          )
            controller.receive(event.from, signal.value);
        }
        return NO_WRITE;
      },
    };
  });
  const name = active && contact(active.view.peer);
  useEffect(() => {
    if (!ready) return;
    setDialer(calls);
    return () => {
      setDialer(null);
      calls.end();
    };
  }, [ready, calls, setDialer]);
  useEffect(() => {
    if (active && ((loaded && !name) || prefs?.enabled === false))
      active.calls.end();
    if (active?.view.phase === "incoming" && prefs?.accept === false)
      active.calls.dismiss();
  }, [active, name, loaded, prefs]);
  return receive;
}
