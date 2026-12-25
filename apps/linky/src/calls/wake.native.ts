import { isLang, translations } from "@linky-fit/linky-core/i18n/index";
import * as Notifications from "expo-notifications";
import {
  AppMessages,
  identityFromNsec,
  RelayUrl,
  makeLinkstrRuntime,
  UnixSeconds,
  voiceSignals,
  WrapId,
  WrapInbox,
} from "@linky-fit/linkstr";
import { createVoiceCalls } from "@linky-fit/linky-core/lib/voiceCalls";
import { NOSTR_NSEC_STORAGE_KEY } from "@linky-fit/linky-core/utils/constants";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
import { Effect, Option, Schema, Stream } from "effect";
import { appConfig } from "../platform/config";
import { readSigner } from "../platform/nip55";
import { deviceKv } from "../platform/deviceStorage.native";
import { deviceSecretStore } from "../platform/secretStore.native";
import { readNotificationContext } from "../push/notificationContextFile.native";
import { arePushNotificationsDisabledByUser } from "../push/pushServer";
import { openVoiceMedia, readVoiceMode } from "./media";
import { showSystemCall, hasForegroundCall } from "./system.native";

// A phone may have no mounted UI. Authenticate the exact invitation before acting on system controls.
export async function receiveWake(id: string, wrapId: string) {
  if (
    !Schema.is(WrapId)(wrapId) ||
    arePushNotificationsDisabledByUser(deviceKv)
  )
    return;
  const context = await readNotificationContext();
  const nsec = await deviceSecretStore.read(NOSTR_NSEC_STORAGE_KEY);
  if (!context?.acceptCalls || !nsec) return;
  const identity = identityFromNsec(nsec);
  if (
    !identity ||
    readSigner(identity.pubkey) ||
    identity.pubkey !== context.recipientPubkey
  )
    return;
  const relays = context.readRelays.filter(Schema.is(RelayUrl));
  const options = {
    secretKey: identity.secretKey,
    readRelays: relays,
    writeRelays: relays,
    dmRelays: context.dmRelays?.filter(Schema.is(RelayUrl)),
    allowInsecureLocalhost: appConfig.nostrRelays.allowInsecureLocalhostRelays,
  };
  const runtime = makeLinkstrRuntime(options);
  const sending = new Set<Promise<boolean>>();
  let active = false;
  try {
    const event = await runtime.runPromise(
      Effect.flatMap(WrapInbox, (inbox) =>
        inbox.fetchWrapEvent(wrapId, { timeout: "8 seconds" }),
      ),
    );
    if (
      event?._tag !== "AppMessageReceived" ||
      context.blockedPubkeys.includes(event.from)
    )
      return;
    const name = context.contactNames[event.from];
    const signal = voiceSignals.decode(event);
    if (
      !name ||
      Option.isNone(signal) ||
      signal.value.type !== "invite" ||
      signal.value.callId !== id
    )
      return;

    let close: () => void = () => {};
    const closed = new Promise<void>((resolve) => {
      close = resolve;
    });
    const calls = createVoiceCalls({
      open: (connected, failed, interrupted) =>
        openVoiceMedia(
          readVoiceMode(deviceKv),
          nsec,
          connected,
          failed,
          interrupted,
        ),
      changed(view) {
        active = !!view;
        showSystemCall(view ? { view, calls } : null, name, true);
        if (!view) close();
      },
      ended: () => {},
      missed() {
        const lang = isLang(context.language) ? context.language : "en";
        void Notifications.scheduleNotificationAsync({
          content: { title: name, body: translations[lang].callMissed },
          trigger: null,
        }).catch(() => undefined);
      },
      send: (peer, reply) => {
        const sent = runtime
          .runPromise(
            Effect.flatMap(AppMessages, (messages) =>
              messages.send(voiceSignals.draft(peer, reply)),
            ),
          )
          .then(
            () => true,
            () => false,
          );
        sending.add(sent);
        void sent.then(() => sending.delete(sent));
        return sent;
      },
    });
    if (hasForegroundCall()) return;
    calls.receive(event.from, signal.value);
    if (!active) return;
    // No UI inbox cursor is advanced by this one call's temporary subscription.
    void runtime
      .runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const inbox = yield* WrapInbox;
            const feed = yield* inbox.open({
              since: UnixSeconds.make(nowSeconds() - 3 * 86400),
              yieldDuringBackfill: true,
            });
            yield* Stream.runForEach(
              feed.events,
              ({ event: next, ackForNow }) => {
                if (
                  next._tag === "AppMessageReceived" &&
                  next.from === event.from
                ) {
                  const decoded = voiceSignals.decode(next);
                  if (
                    Option.isSome(decoded) &&
                    decoded.value.callId === id &&
                    decoded.value.type !== "invite"
                  )
                    calls.receive(next.from, decoded.value);
                }
                return ackForNow;
              },
            );
          }),
        ).pipe(Effect.raceFirst(Effect.promise(() => closed))),
      )
      .catch(() => calls.end())
      .finally(async () => {
        // Decline and hangup are sent just before the call closes.
        await Promise.all(sending);
        await runtime.dispose();
      });
  } finally {
    if (!active) await runtime.dispose();
  }
}
