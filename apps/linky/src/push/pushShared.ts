import * as Lstr from "@linky-fit/linkstr";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { reportAppLog } from "@linky-fit/linky-core/inspector";
import { pushedWrapCopy } from "@linky-fit/linky-core/lib/chat";
import type { KeyValuePort } from "@linky-fit/linky-core/platform";
import {
  useLatest,
  usePushToast,
  useTranslation,
} from "@linky-fit/linky-core/react/misc";
import { currentNsecAtom } from "@linky-fit/linky-core/state/session";
import * as U from "@linky-fit/linky-core/utils";
import {
  RECURRING_REMINDER_GRACE_SEC,
  type RecurringPaymentOrder,
  reminderNotesFor,
  reminderTimesFor,
} from "@linky-fit/recurring-payment";
import { Schema } from "effect";
import React from "react";
import type { RecurringReminderNotes } from "../platform/browserStorage.web";
const INSTALL_KEY = "linky.push_installation_id";
const DISABLED_KEY = "linky.push_notifications_disabled";
export type PushRegistrationResult =
  | { success: true }
  | { success: false; error?: string; reason?: "no_push_distributor" };
export interface OwnershipProof {
  event: Lstr.SignedPlainEvent;
  pubkey: string;
}
const decodeChallenge = Schema.decodeUnknownSync(
  Schema.Struct({
    action: Schema.Literals(["subscribe", "unsubscribe"]),
    challenge: U.NonBlankString,
    expiresAt: Schema.Finite,
    pubkey: U.NonBlankString,
  }),
);
export const readErrorMessage = async (res: Response): Promise<string> =>
  (await res.text().catch(() => "")).trim() || `HTTP ${res.status}`;
export const postJson = (url: string, body: unknown) =>
  fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
export async function proveOwnership(
  serverUrl: string,
  currentNsec: string,
  action: "subscribe" | "unsubscribe",
) {
  const id = Lstr.identityFromNsec(currentNsec);
  if (!id) throw new Error("Invalid nsec");
  const res = await postJson(`${serverUrl}/auth/challenge`, {
    action,
    pubkey: id.pubkey,
  });
  if (!res.ok) throw new Error(await readErrorMessage(res));
  const challenge = decodeChallenge(await res.json());
  const proof: OwnershipProof = {
    event: Lstr.makePushOwnershipProof(
      { action, challenge: challenge.challenge },
      id.secretKey,
      Lstr.UnixSeconds.make(U.nowSeconds()),
    ),
    pubkey: id.pubkey,
  };
  return { challenge, proof };
}
export async function unregisterOnServer(
  serverUrl: string,
  currentNsec: string,
  path: "/unsubscribe" | "/native/unsubscribe",
  target: { endpoint: string } | { token: string },
): Promise<boolean> {
  const { proof } = await proveOwnership(serverUrl, currentNsec, "unsubscribe");
  return (
    await postJson(`${serverUrl}${path}`, {
      ...target,
      recipientPubkeys: [proof.pubkey],
      proofs: [proof],
    })
  ).ok;
}
export async function syncRecurringReminders(
  serverUrl: string,
  currentNsec: string,
  notifyAtSecs: readonly number[],
): Promise<{ success: boolean; error?: string }> {
  try {
    const { proof } = await proveOwnership(serverUrl, currentNsec, "subscribe");
    const res = await postJson(`${serverUrl}/reminders`, {
      pubkey: proof.pubkey,
      notifyAtSecs: [...notifyAtSecs],
      proofs: [proof],
    });
    return res.ok
      ? { success: true }
      : { success: false, error: await readErrorMessage(res) };
  } catch (e) {
    return { success: false, error: String(e ?? "") };
  }
}
export const getOrCreatePushInstallationId = (kv: KeyValuePort): string => {
  const existing = kv.getItem(INSTALL_KEY);
  if (existing?.trim()) return existing;
  const id =
    typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : U.encodeBase64Url(crypto.getRandomValues(new Uint8Array(16)));
  kv.setItem(INSTALL_KEY, id);
  return id;
};
export const makePushRegistrationStore = (
  kv: KeyValuePort,
  idKey: string,
  pubkeyKey: string,
) => ({
  read: () => ({ id: kv.getItem(idKey), pubkey: kv.getItem(pubkeyKey) }),
  write: (id: string, pubkey: string) => (
    kv.setItem(idKey, id),
    kv.setItem(pubkeyKey, pubkey)
  ),
  clear: () => (kv.removeItem(idKey), kv.removeItem(pubkeyKey)),
});
export const arePushNotificationsDisabledByUser = (kv: KeyValuePort) =>
  kv.getItem(DISABLED_KEY) === "1";
export const setPushNotificationsDisabledByUser = (
  kv: KeyValuePort,
  disabled: boolean,
) => (disabled ? kv.setItem(DISABLED_KEY, "1") : kv.removeItem(DISABLED_KEY));
export const NotificationContext = Schema.Struct({
  recipientPubkey: Lstr.Pubkey,
  readRelays: Schema.Array(Schema.String),
  language: Schema.String,
  operatorPubkey: Schema.NullOr(Lstr.Pubkey),
  contactNames: Schema.Record(Schema.String, Schema.String),
  blockedPubkeys: Schema.Array(Schema.String),
});
export type NotificationContext = typeof NotificationContext.Type;
export interface PushedNotification {
  readonly title: string;
  readonly body: string;
  readonly senderPubkey: Lstr.Pubkey | null;
}
export const contactNamesOf = (
  contacts: readonly {
    readonly archivedAtSec?: number | string | null | undefined;
    readonly name?: string | null | undefined;
    readonly nameSetByUser?: number | boolean | null | undefined;
    readonly npub?: string | null | undefined;
  }[],
): Record<string, string> => {
  const nameOf = U.createContactNameFormatter(contacts);
  const names: Record<string, string> = {};
  for (const c of contacts) {
    if (U.isDeletedContact(c)) continue;
    const pubkey = Lstr.decodeNpub(
      U.normalizeNpubIdentifier(c.npub ?? "") ?? "",
    );
    const name = nameOf(c);
    if (pubkey && name) names[pubkey] = name;
  }
  return names;
};
export const pushedNotificationOf = (
  event: Lstr.WrapInboxEvent,
  context: NotificationContext,
): PushedNotification | "blocked" | null => {
  const copy = pushedWrapCopy(event, context);
  if (!copy) return null;
  if (copy.senderPubkey && context.blockedPubkeys.includes(copy.senderPubkey))
    return "blocked";
  return {
    title:
      copy.senderPubkey === null
        ? "Linky"
        : (context.contactNames[copy.senderPubkey] ??
          U.formatShortNpub(Lstr.encodeNpub(copy.senderPubkey))),
    body: copy.body,
    senderPubkey: copy.senderPubkey,
  };
};
export interface PushSettingOps {
  readonly arePushNotificationsDisabledByUser: () => boolean;
  readonly isEnabled: (nsec: string | null) => Promise<boolean>;
  readonly registerPushNotifications: (
    currentNsec: string,
  ) => Promise<PushRegistrationResult>;
  readonly requestNotificationPermission: () => Promise<boolean>;
  readonly setPushNotificationsDisabledByUser: (disabled: boolean) => void;
  readonly unregisterPushNotifications: (
    currentNsec: string,
  ) => Promise<boolean>;
}
export interface PushNotificationsSetting {
  enabled: boolean;
  isBusy: boolean;
  setEnabled: (enabled: boolean) => Promise<boolean>;
}
export const usePushNotificationsSetting = (
  ops: PushSettingOps,
): PushNotificationsSetting => {
  const currentNsec = useAtomValue(currentNsecAtom);
  const { t } = useTranslation();
  const pushToast = usePushToast();
  const [enabled, setEnabledState] = React.useState(false);
  const [isBusy, setIsBusy] = React.useState(false);
  React.useEffect(() => {
    let active = true;
    const check = async () =>
      !ops.arePushNotificationsDisabledByUser() &&
      (await ops.isEnabled(currentNsec));
    void check()
      .catch(() => false)
      .then((v) => active && setEnabledState(v));
    return () => {
      active = false;
    };
  }, [currentNsec, ops]);
  const setEnabled = React.useCallback(
    async (next: boolean): Promise<boolean> => {
      if (!currentNsec)
        return (pushToast(t("notificationsNotLoggedIn")), false);
      setIsBusy(true);
      try {
        if (!next) {
          if (!(await ops.unregisterPushNotifications(currentNsec)))
            return (pushToast(t("notificationsDisableError")), true);
          setEnabledState(false);
          pushToast(t("notificationsDisabled"));
          return false;
        }
        pushToast(t("notificationsRegistering"));
        if (!(await ops.requestNotificationPermission())) {
          ops.setPushNotificationsDisabledByUser(true);
          pushToast(t("notificationsDenied"));
          return false;
        }
        const res = await ops.registerPushNotifications(currentNsec);
        if (!res.success) {
          ops.setPushNotificationsDisabledByUser(true);
          pushToast(
            res.reason === "no_push_distributor"
              ? t("notificationsNoPushDistributor")
              : (res.error ?? t("notificationsError")),
          );
          return false;
        }
        ops.setPushNotificationsDisabledByUser(false);
        setEnabledState(true);
        pushToast(t("notificationsRegistered"));
        return true;
      } catch {
        pushToast(t("notificationsError"));
        return enabled;
      } finally {
        setIsBusy(false);
      }
    },
    [currentNsec, enabled, ops, pushToast, t],
  );
  return { enabled, isBusy, setEnabled };
};
export const useRecurringReminderSync = ({
  currentNsec,
  enabled,
  kv,
  orders,
  storeReminderNotes,
  syncReminders,
}: {
  currentNsec: string | null;
  enabled: boolean;
  orders: ReadonlyArray<RecurringPaymentOrder>;
  kv: KeyValuePort;
  syncReminders: (
    nsec: string,
    notifyAtSecs: readonly number[],
  ) => Promise<{ success: boolean; error?: string }>;
  storeReminderNotes?: (notes: RecurringReminderNotes) => Promise<void>;
}): void => {
  const [nowSec, setNowSec] = React.useState(U.nowSeconds);
  const reminders = React.useMemo(
    () => ({
      times: reminderTimesFor(orders, nowSec),
      notes: reminderNotesFor(orders, nowSec),
    }),
    [nowSec, orders],
  );
  const nextAt = reminders.times[0];
  React.useEffect(() => {
    if (nextAt === undefined) return;
    const t = setTimeout(
      () => setNowSec(U.nowSeconds()),
      Math.min(
        (nextAt - RECURRING_REMINDER_GRACE_SEC) * 1000 - Date.now(),
        2 ** 31 - 1,
      ),
    );
    return () => clearTimeout(t);
  }, [nextAt, nowSec]);
  const timesKey = reminders.times.join(",");
  const notesKey = JSON.stringify([...reminders.notes]);
  const latest = useLatest(reminders);
  React.useEffect(() => {
    if (!enabled || !currentNsec) return;
    let cancelled = false;
    const t = setTimeout(() => {
      void (async () => {
        const { times, notes } = latest.current;
        const key = times.join(",");
        await storeReminderNotes?.(notes).catch(() => {});
        const pub = !cancelled
          ? Lstr.identityFromNsec(currentNsec)?.pubkey
          : null;
        if (!pub) return;
        const sk = `${U.RECURRING_REMINDERS_SYNCED_STORAGE_KEY_PREFIX}${pub}`;
        const [atText, ...rest] = (kv.getItem(sk) ?? "").split(":");
        const now = Date.now();
        if (
          rest.join(":") === key &&
          now - Number.parseInt(atText ?? "", 10) < 12 * 3_600_000
        )
          return;
        const res = await syncReminders(currentNsec, times);
        if (cancelled) return;
        if (res.success) kv.setItem(sk, `${now}:${key}`);
        reportAppLog({
          tag: "recurring.remindersSynced",
          summary: res.success
            ? `recurring reminders synced (${times.length})`
            : "recurring reminders sync failed",
          payload: {
            count: times.length,
            notifyAtSecs: times,
            ...(res.success ? {} : { error: res.error ?? "unknown" }),
          },
        });
      })();
    }, 2_000);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [
    currentNsec,
    enabled,
    kv,
    latest,
    notesKey,
    storeReminderNotes,
    syncReminders,
    timesKey,
  ]);
};
