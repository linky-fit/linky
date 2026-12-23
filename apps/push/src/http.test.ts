import * as calls from "./calls";
import * as push from "./push";
import { afterEach, describe, expect, it, spyOn } from "bun:test";
import {
  derivePubkey,
  makePushOwnershipProof,
  NostrSecretKey,
  UnixSeconds,
} from "@linky-fit/linkstr";

import { createHash, createHmac } from "node:crypto";
import { isRecord } from "./guards";
import { loadConfig } from "./config";
import { createHttpHandler } from "./http";
import { OwnershipVerifier } from "./ownership";
import { InMemoryRateLimiter } from "./rateLimit";
import { clientIp } from "./requestSecurity";
import { PushStorage } from "./storage";

const secretKey = NostrSecretKey.make(new Uint8Array(32).fill(1));
const pubkey = derivePubkey(secretKey);
const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const stop of cleanup.splice(0)) stop();
});

function serve(extraEnv: Record<string, string> = {}) {
  const config = loadConfig({
    PUSH_VAPID_SUBJECT: "mailto:test@example.com",
    PUSH_VAPID_PUBLIC_KEY: "unused",
    PUSH_VAPID_PRIVATE_KEY: "unused",
    ...extraEnv,
  });
  const storage = new PushStorage(":memory:");
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: createHttpHandler({
      config,
      storage,
      ownershipVerifier: new OwnershipVerifier({
        proofMaxAgeSeconds: 300,
        loadChallenge: (nonce) => storage.getChallenge(nonce),
      }),
      rateLimiter: new InMemoryRateLimiter(),
      pushDelivery: { fcmDeliveryEnabled: false },
    }),
  });
  cleanup.push(() => {
    server.stop(true);
    storage.close();
  });
  return { server, storage };
}

function post(
  server: Bun.Server<undefined>,
  path: string,
  body: unknown,
  forwarded = "",
) {
  return fetch(new URL(path, server.url), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": forwarded,
    },
    body: JSON.stringify(body),
  });
}

describe("push HTTP boundaries", () => {
  it("only wakes opted-in devices once and revokes their wake digest on re-registration", async () => {
    const { server, storage } = serve();
    const key = "ab".repeat(32);
    const digest = createHash("sha256").update(key, "hex").digest("hex");
    const now = Math.floor(Date.now() / 1000);
    const token = "ExponentPushToken[test]";
    const register = (
      digests: string[],
      voip?: { voipToken: string; apns?: { bundle: string; sandbox: boolean } },
    ) => {
      const challenge = storage.createChallenge(
        pubkey,
        "subscribe",
        Date.now() + 60000,
        Date.now(),
      );
      const event = makePushOwnershipProof(
        { action: "subscribe", challenge },
        secretKey,
        UnixSeconds.make(now),
      );
      return post(server, "/native/subscribe", {
        recipientPubkeys: [pubkey],
        proofs: [{ pubkey, event }],
        device: {
          platform: "expo",
          token,
          dataOnly: !voip,
          calls: { digests, voipToken: null, ...voip },
        },
      });
    };
    const deliver = spyOn(push, "sendExpoPushMessage").mockResolvedValue({
      status: "ok",
    });
    cleanup.push(() => deliver.mockRestore());
    expect((await register([digest])).status).toBe(200);
    const data = {
      callId: crypto.randomUUID(),
      wrapId: "b".repeat(64),
      expiresAt: now + 30,
    };
    expect(
      (await post(server, "/call", { ...data, key, expiresAt: now - 1 }))
        .status,
    ).toBe(400);
    expect((await post(server, "/call", { ...data, key: digest })).status).toBe(
      202,
    );
    expect(deliver).not.toHaveBeenCalled();
    for (let i = 0; i < 2; i++)
      expect((await post(server, "/call", { ...data, key })).status).toBe(202);
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(deliver.mock.calls[0]?.[0]).toEqual({
      to: token,
      priority: "high",
      expiration: data.expiresAt,
      data: { type: "voice_call", ...data },
    });
    const voipToken = "f".repeat(64);
    const config = {
      team: "test",
      keyId: "test",
      key: "test",
      bundle: "fit.linky.app",
      sandbox: false,
    };
    const apns = { bundle: "fit.linky.expo.dev", sandbox: true };
    expect((await register([digest], { voipToken, apns })).status).toBe(200);
    expect(
      calls.callDestination(config, storage.callDevices(digest)[0]!),
    ).toEqual({
      sandbox: true,
      host: "https://api.sandbox.push.apple.com",
      topic: "fit.linky.expo.dev.voip",
    });
    expect(
      (
        await register([digest], {
          voipToken,
          apns: { ...apns, bundle: "other.app" },
        })
      ).status,
    ).toBe(400);
    expect((await register([digest], { voipToken })).status).toBe(200);
    expect(
      calls.callDestination(config, storage.callDevices(digest)[0]!),
    ).toEqual({
      sandbox: false,
      host: "https://api.push.apple.com",
      topic: "fit.linky.app.voip",
    });
    expect(
      (
        await register([digest], {
          voipToken,
          apns: { ...apns, sandbox: false },
        })
      ).status,
    ).toBe(200);
    expect(
      calls.callDestination(
        { ...config, sandbox: true },
        storage.callDevices(digest)[0]!,
      ).host,
    ).toBe("https://api.push.apple.com");
    expect((await register([])).status).toBe(200);
    expect(storage.callDevices(digest)).toEqual([]);
  });
  it("requires a fresh unsubscribe proof to forget an identity", async () => {
    const { server, storage } = serve();
    const request = (action: "subscribe" | "unsubscribe") => {
      const challenge = storage.createChallenge(
        pubkey,
        action,
        Date.now() + 60000,
        Date.now(),
      );
      const event = makePushOwnershipProof(
        { action, challenge },
        secretKey,
        UnixSeconds.make(Math.floor(Date.now() / 1000)),
      );
      return () =>
        post(server, "/unsubscribe-all", {
          pubkey,
          proofs: [{ pubkey, event }],
        });
    };
    expect((await request("subscribe")()).status).toBe(401);
    const remove = request("unsubscribe");
    expect((await remove()).status).toBe(200);
    expect((await remove()).status).toBe(401);
  });
  it("issues temporary coturn credentials once per signed challenge", async () => {
    const { server, storage } = serve({ PUSH_TURN_SECRET: "test-secret" });
    const now = Math.floor(Date.now() / 1000);
    const challenge = storage.createChallenge(
      pubkey,
      "subscribe",
      Date.now() + 60000,
      Date.now(),
    );
    const event = makePushOwnershipProof(
      { action: "subscribe", challenge },
      secretKey,
      UnixSeconds.make(now),
    );
    const request = () =>
      post(server, "/turn", { pubkey, proofs: [{ pubkey, event }] });
    expect((await post(server, "/turn", { pubkey })).status).toBe(400);
    const response = await request();
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body: unknown = await response.json();
    if (!isRecord(body) || typeof body.username !== "string")
      throw new Error("Missing TURN username");
    const { username, credential } = body;
    expect(Number(username.split(":")[0])).toBeGreaterThanOrEqual(now + 3600);
    expect(username).not.toContain(pubkey);
    expect(credential).toBe(
      createHmac("sha1", "test-secret").update(username).digest("base64"),
    );
    expect((await request()).status).toBe(401);
    expect((await post(serve().server, "/turn", {})).status).toBe(503);
  });

  it("rate-limits the socket peer despite changing forged forwarding headers", async () => {
    const { server } = serve({ PUSH_RATE_LIMIT_AUTH_MAX: "1" });
    expect(
      (await post(server, "/auth/challenge", { pubkey }, "1.1.1.1")).status,
    ).toBe(200);
    expect(
      (await post(server, "/auth/challenge", { pubkey }, "8.8.8.8")).status,
    ).toBe(429);
  });

  it("trusts only the rightmost untrusted hop behind an explicitly trusted proxy", async () => {
    const { server } = serve({
      PUSH_RATE_LIMIT_AUTH_MAX: "1",
      PUSH_TRUSTED_PROXY_IPS: "127.0.0.1",
    });
    expect(
      (await post(server, "/auth/challenge", { pubkey }, "1.1.1.1, 8.8.8.8"))
        .status,
    ).toBe(200);
    expect(
      (await post(server, "/auth/challenge", { pubkey }, "9.9.9.9, 8.8.8.8"))
        .status,
    ).toBe(429);
    expect(
      (await post(server, "/auth/challenge", { pubkey }, "1.1.1.1")).status,
    ).toBe(200);
    expect(
      clientIp("127.0.0.1", "invalid, 127.0.0.2", ["127.0.0.1", "127.0.0.2"]),
    ).toBe("127.0.0.1");
  });

  it("does not log the identity or client IP when issuing a challenge", async () => {
    const { server } = serve();
    const log = spyOn(console, "info").mockImplementation(() => {});
    try {
      expect((await post(server, "/auth/challenge", { pubkey })).status).toBe(
        200,
      );
      expect(log.mock.calls).toEqual([
        ["[push] challenge issued action=subscribe"],
      ]);
    } finally {
      log.mockRestore();
    }
  });

  it("rejects unsafe endpoints and still accepts a signed browser subscription", async () => {
    const { server, storage } = serve();
    const nonce = storage.createChallenge(
      pubkey,
      "subscribe",
      Date.now() + 60_000,
      Date.now(),
    );
    const event = makePushOwnershipProof(
      { action: "subscribe", challenge: nonce },
      secretKey,
      UnixSeconds.make(Math.floor(Date.now() / 1000)),
    );
    const body = {
      recipientPubkeys: [pubkey],
      proofs: [{ pubkey, event }],
      subscription: {
        endpoint: "https://fcm.googleapis.com/fcm/send/test",
        keys: { p256dh: "key", auth: "auth" },
      },
    };
    for (const endpoint of [
      "http://fcm.googleapis.com/test",
      "https://127.0.0.1/test",
      "https://[::1]/test",
      "https://user:pass@fcm.googleapis.com/test",
      "https://fcm.googleapis.com:8443/test",
      "https://metadata.internal/test",
    ]) {
      expect(
        (
          await post(server, "/subscribe", {
            ...body,
            subscription: { ...body.subscription, endpoint },
          })
        ).status,
      ).toBe(400);
    }
    expect(storage.getSubscriptionsForPubkeys([pubkey]).size).toBe(0);
    expect((await post(server, "/subscribe", body)).status).toBe(200);
    expect(
      storage.getSubscriptionsForPubkeys([pubkey]).get(pubkey)?.[0]?.endpoint,
    ).toBe(body.subscription.endpoint);
  });
  it("registers and unregisters Expo devices without Firebase and rejects non-Expo tokens", async () => {
    const { server, storage } = serve();
    const proofFor = (action: "subscribe" | "unsubscribe") => {
      const nonce = storage.createChallenge(
        pubkey,
        action,
        Date.now() + 60_000,
        Date.now(),
      );
      return {
        pubkey,
        event: makePushOwnershipProof(
          { action, challenge: nonce },
          secretKey,
          UnixSeconds.make(Math.floor(Date.now() / 1000)),
        ),
      };
    };
    const subscribe = (device: unknown) =>
      post(server, "/native/subscribe", {
        recipientPubkeys: [pubkey],
        proofs: [proofFor("subscribe")],
        device,
      });

    for (const token of [
      "fcm-token",
      "ExponentPushToken[]",
      "ExponentPushToken[abc",
      "ExponentPushToken[a b]",
      `ExponentPushToken[${"a".repeat(4096)}]`,
    ]) {
      expect((await subscribe({ platform: "expo", token })).status).toBe(400);
    }
    expect((await subscribe({ platform: "ios", token: "x" })).status).toBe(400);
    const android = await subscribe({ platform: "android", token: "fcm" });
    expect(android.status).toBe(503);
    expect(await android.json()).toMatchObject({
      error: "native_push_unavailable",
    });

    expect(
      (
        await subscribe({
          platform: "expo",
          token: "ExponentPushToken[abc]",
          dataOnly: "yes",
        })
      ).status,
    ).toBe(400);
    expect(
      (await subscribe({ platform: "expo", token: "ExponentPushToken[abc]" }))
        .status,
    ).toBe(200);
    expect(
      (
        await subscribe({
          platform: "expo",
          token: "ExpoPushToken[def]",
          dataOnly: true,
        })
      ).status,
    ).toBe(200);
    expect(
      storage
        .getNativeSubscriptionsForPubkeys([pubkey])
        .get(pubkey)
        ?.map(({ platform, token, dataOnly }) => ({
          platform,
          token,
          dataOnly,
        })),
    ).toEqual([
      { platform: "expo", token: "ExponentPushToken[abc]", dataOnly: false },
      { platform: "expo", token: "ExpoPushToken[def]", dataOnly: true },
    ]);

    expect(
      (
        await post(server, "/native/unsubscribe", {
          token: "ExponentPushToken[abc]",
          recipientPubkeys: [pubkey],
          proofs: [proofFor("unsubscribe")],
        })
      ).status,
    ).toBe(200);
    expect(
      storage
        .getNativeSubscriptionsForPubkeys([pubkey])
        .get(pubkey)
        ?.map(({ token }) => token),
    ).toEqual(["ExpoPushToken[def]"]);
  });
});
