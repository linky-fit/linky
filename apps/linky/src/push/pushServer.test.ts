import { encodeNsec, verifyPushOwnershipProof } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { memoryKv } from "@linky-fit/linky-core/testing/appRegistry";
import { Result } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  arePushNotificationsDisabledByUser,
  getOrCreatePushInstallationId,
  setPushNotificationsDisabledByUser,
  syncRecurringReminders,
  unregisterOnServer,
} from "./pushServer";

const SERVER = "https://push.example";
const { pubkey: PUBKEY, secretKey } = makeIdentity();
const NSEC = encodeNsec(secretKey);

const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null
    ? Object.fromEntries(Object.entries(value))
    : {};

let requests: Array<{ path: string; body: Record<string, unknown> }>;
let refused: string | null;

beforeEach(() => {
  requests = [];
  refused = null;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      const path = url.slice(SERVER.length);
      const body = asRecord(JSON.parse(String(init.body)));
      requests.push({ path, body });
      if (path === "/auth/challenge")
        return Response.json({
          action: body.action,
          challenge: `challenge-${String(body.action)}`,
          expiresAt: Date.now() + 60_000,
          pubkey: PUBKEY,
        });
      return path === refused
        ? new Response("busy", { status: 503 })
        : new Response("");
    }),
  );
});

afterEach(() => vi.unstubAllGlobals());

describe("push server protocol", () => {
  it("proves ownership of the pubkey for the action it asks for", async () => {
    expect(
      await unregisterOnServer(SERVER, NSEC, "/native/unsubscribe", {
        token: "ExponentPushToken[a]",
      }),
    ).toBe(true);

    const [challenge, unsubscribe] = requests;
    expect(challenge).toEqual({
      path: "/auth/challenge",
      body: { action: "unsubscribe", pubkey: PUBKEY },
    });
    expect(unsubscribe?.path).toBe("/native/unsubscribe");
    expect(unsubscribe?.body).toMatchObject({
      token: "ExponentPushToken[a]",
      recipientPubkeys: [PUBKEY],
    });
    const proofs = unsubscribe?.body.proofs;
    const verified = verifyPushOwnershipProof(
      asRecord(Array.isArray(proofs) ? proofs[0] : null).event,
    );
    expect(Result.isSuccess(verified) && verified.success).toMatchObject({
      action: "unsubscribe",
      challenge: "challenge-unsubscribe",
      event: { pubkey: PUBKEY },
    });
  });

  it("replaces the reminder set and reports a refusal", async () => {
    expect(await syncRecurringReminders(SERVER, NSEC, [100, 200])).toEqual({
      success: true,
    });
    expect(requests.at(-1)).toMatchObject({
      path: "/reminders",
      body: { pubkey: PUBKEY, notifyAtSecs: [100, 200] },
    });

    refused = "/reminders";
    const log = vi.fn();
    expect(await syncRecurringReminders(SERVER, NSEC, [], log)).toEqual({
      success: false,
      error: "busy",
    });
    expect(log).toHaveBeenCalledWith("recurring reminders sync server error", {
      count: 0,
      errorMessage: "busy",
      status: 503,
    });
  });
});

describe("push storage", () => {
  it("keeps one installation id per device", () => {
    const { kv } = memoryKv();
    const id = getOrCreatePushInstallationId(kv);
    expect(id).not.toBe("");
    expect(getOrCreatePushInstallationId(kv)).toBe(id);
  });

  it("remembers that the user turned notifications off", () => {
    const { kv, items } = memoryKv();
    setPushNotificationsDisabledByUser(kv, true);
    expect(items.get("linky.push_notifications_disabled")).toBe("1");
    expect(arePushNotificationsDisabledByUser(kv)).toBe(true);
    setPushNotificationsDisabledByUser(kv, false);
    expect(arePushNotificationsDisabledByUser(kv)).toBe(false);
  });
});
