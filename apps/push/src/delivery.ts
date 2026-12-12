import * as linkstr from "@linky-fit/linkstr";
import { cert, getApps, initializeApp } from "firebase-admin/app";
import * as fb from "firebase-admin/messaging";
import { createHash } from "node:crypto";
import { promises as dns, type LookupAddress } from "node:dns";
import * as net from "node:net";
// Bun shadows bare "undici" with a shim; pinned TLS needs the npm package.
import { Agent, request } from "undici/index.js";
import * as webpush from "web-push";
import type { PushServiceConfig } from "./http";
import type { PushStorage, StoredNativeSub, StoredSub } from "./storage";

export const MAX_PUSH_RESPONSE_BYTES = 16 * 1024;
const WRAP_LOOKBACK_SEC = 3 * 24 * 60 * 60;
export type PushNotificationData =
  | {
      type: "nostr_inbox";
      outerEventId: string;
      recipientPubkey: string;
      recipientNpub: string;
      createdAt: number;
    }
  | {
      type: "recurring_reminder";
      recipientPubkey: string;
      recipientNpub: string;
      notifyAtSec: number;
    };

export const hashSecret = (v: string) =>
  createHash("sha256").update(v).digest("hex").slice(0, 16);
export const isRecord = (
  v: unknown,
): v is Record<string | number | symbol, unknown> =>
  typeof v === "object" && v !== null;
const mkBlock = (cidrs: string, type: net.IPVersion) => {
  const list = new net.BlockList();
  for (const c of cidrs.split(" ")) {
    const [addr, pfx] = c.split("/");
    list.addSubnet(addr, Number(pfx), type);
  }
  return list;
};
const v4Res = mkBlock(
  "0.0.0.0/8 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 169.254.0.0/16 172.16.0.0/12 192.0.0.0/24 192.0.2.0/24 192.88.99.0/24 192.168.0.0/16 198.18.0.0/15 198.51.100.0/24 203.0.113.0/24 224.0.0.0/4 240.0.0.0/4",
  "ipv4",
);
// Only 2000::/3 is IANA global unicast IPv6; subtract reserved transition/doc ranges.
const v6Pub = mkBlock("2000::/3", "ipv6");
const v6Res = mkBlock("2001::/23 2001:db8::/32 2002::/16 3fff::/20", "ipv6");
export const isPublicAddress = (ip: string) => {
  try {
    const family = net.isIPv4(ip) ? "ipv4" : "ipv6";
    const addr = new net.SocketAddress({ address: ip, family });
    return family === "ipv4"
      ? !v4Res.check(addr)
      : v6Pub.check(addr) && !v6Res.check(addr);
  } catch {
    return false;
  }
};
export function parsePushEndpoint(ep: string) {
  const u = URL.parse(ep);
  const h = u?.hostname.toLowerCase() ?? "";
  const bad =
    !u ||
    ep.length > 4096 ||
    u.protocol !== "https:" ||
    Boolean(u.port || u.username || u.password || u.hash) ||
    /^[\d.]+$/.test(h) ||
    h.includes(":") ||
    h === "localhost" ||
    /\.(localhost|local|internal)$/.test(h) ||
    !h.includes(".");
  if (bad) throw new Error("Push endpoint must be public HTTPS on port 443");
  return u;
}
const defaultAgent = (lookup: net.LookupFunction) =>
  new Agent({ connect: { lookup }, maxHeaderSize: 16 * 1024 });

export async function postPushRequest(
  url: URL,
  addrs: LookupAddress[],
  details: webpush.RequestDetails,
  signal: AbortSignal,
  mkAgent: (l: net.LookupFunction) => Agent = defaultAgent,
) {
  const lookup: net.LookupFunction = (_h, opts, cb) => {
    const first = addrs[0];
    if (!first) cb(new Error("No push provider addresses"), "", 0);
    else if (opts.all) cb(null, addrs);
    else cb(null, first.address, first.family);
  };
  const agent = mkAgent(lookup);
  try {
    const { headers, body } = details;
    const res = await request(url, {
      method: "POST",
      headers,
      body,
      dispatcher: agent,
      signal,
    });
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    if (res.body)
      for await (const c of res.body) {
        if (!(c instanceof Uint8Array)) throw new Error("Bad response chunk");
        if ((bytes += c.byteLength) > MAX_PUSH_RESPONSE_BYTES)
          throw new Error("Push provider response exceeds size limit");
        chunks.push(c);
      }
    const statusCode = res.statusCode;
    if (statusCode < 200 || statusCode >= 300) {
      const err = new Error(`Push provider returned HTTP ${statusCode}`);
      throw Object.assign(err, {
        statusCode,
        body: Buffer.concat(chunks).toString("utf8"),
      });
    }
  } finally {
    await agent.destroy();
  }
}

const defaultNet = {
  lookup: (h: string) => dns.lookup(h, { all: true }),
  post: postPushRequest,
};

export async function sendWebPushRequest(
  details: webpush.RequestDetails,
  io: {
    lookup: (h: string) => Promise<LookupAddress[]>;
    post: typeof postPushRequest;
  } = defaultNet,
) {
  const url = parsePushEndpoint(details.endpoint);
  const sig = AbortSignal.timeout(12_000);
  const onAbort = new Promise<never>((_, rej) =>
    sig.addEventListener("abort", () => rej(sig.reason), { once: true }),
  );
  const addrs = await Promise.race([io.lookup(url.hostname), onAbort]);
  if (!addrs.length || !addrs.every((a) => isPublicAddress(a.address)))
    throw new Error("Push endpoint resolves to a non-public address");
  await io.post(url, addrs, details, sig);
}

const bodyOf = (d: PushNotificationData) =>
  d.type === "recurring_reminder"
    ? "Pravidelná platba je připravena. Otevřete Linky."
    : "Nová aktivita v Linky";
const ttlOf = (d: PushNotificationData) =>
  d.type === "recurring_reminder" ? 3600 : 86_400;
const titleOf = (d: PushNotificationData) => {
  const s = (d.recipientNpub || d.recipientPubkey).trim();
  const label = s.length <= 18 ? s : `${s.slice(0, 10)}...${s.slice(-6)}`;
  return label ? `Linky - ${label}` : "Linky";
};

function isWebPermanent(err: unknown) {
  if (!isRecord(err) || typeof err.statusCode !== "number") return false;
  if (err.statusCode === 404 || err.statusCode === 410) return true;
  if (
    (err.statusCode !== 400 && err.statusCode !== 401) ||
    typeof err.body !== "string"
  )
    return false;
  try {
    const p: unknown = JSON.parse(err.body);
    return (
      isRecord(p) &&
      (p.message === "VAPID public key mismatch" ||
        p.reason === "VapidPkHashMismatch")
    );
  } catch {
    return false;
  }
}

function createMessaging(json: string | null) {
  if (!json) return null;
  try {
    const p: unknown = JSON.parse(json);
    if (!isRecord(p)) return null;
    const [projectId, clientEmail, privateKey] = [
      p.project_id,
      p.client_email,
      p.private_key,
    ];
    if (
      typeof projectId !== "string" ||
      typeof clientEmail !== "string" ||
      typeof privateKey !== "string"
    )
      return null;
    const credential = cert({ projectId, clientEmail, privateKey });
    return fb.getMessaging(
      getApps()[0] ?? initializeApp({ credential, projectId }),
    );
  } catch {
    return null;
  }
}

async function sendExpo(
  sub: StoredNativeSub,
  data: PushNotificationData,
  token: string | null,
) {
  const rem = data.type === "recurring_reminder";
  const vis =
    sub.dataOnly && !rem
      ? {}
      : {
          title: titleOf(data),
          body: bodyOf(data),
          sound: "default",
          channelId: "linky_messages",
          mutableContent: true,
        };
  const route = rem ? "#wallet" : "#contacts";
  const msg = {
    to: sub.token,
    priority: "high",
    ttl: ttlOf(data),
    data: { ...data, route },
    ...vis,
  };
  const headers: Record<string, string> = {
    accept: "application/json",
    "content-type": "application/json",
  };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch("https://exp.host/--/api/v2/push/send", {
    method: "POST",
    headers,
    body: JSON.stringify(msg),
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) {
    await res.body?.cancel();
    throw new Error(`Expo push failed: http_${res.status}`);
  }
  const p: unknown = await res.json();
  const t = isRecord(p) ? p.data : null;
  if (!isRecord(t) || (t.status !== "ok" && t.status !== "error"))
    throw new Error("Expo push failed: malformed_response");
  if (t.status === "ok") return;
  const raw = isRecord(t.details) ? t.details.error : null;
  // Expo error codes are identifiers; anything else may echo the token.
  const code =
    typeof raw === "string" && /^[A-Za-z]{1,64}$/.test(raw) ? raw : "error";
  throw new Error(`Expo push failed: ticket_${code}`);
}

const isExpoPerm = (e: unknown) =>
  e instanceof Error &&
  e.message === "Expo push failed: ticket_DeviceNotRegistered";
const isFcmPerm = (e: unknown) =>
  isRecord(e) &&
  (e.code === "messaging/invalid-registration-token" ||
    e.code === "messaging/registration-token-not-registered");

export function createPushDelivery(
  cfg: PushServiceConfig,
  storage: PushStorage,
) {
  webpush.setVapidDetails(
    cfg.vapidSubject,
    cfg.vapidPublicKey,
    cfg.vapidPrivateKey,
  );
  const messaging = createMessaging(cfg.firebaseServiceAccountJson);

  async function track(
    kind: "web" | "native",
    id: number,
    key: string,
    send: () => Promise<void>,
    isPerm: (e: unknown) => boolean,
  ) {
    try {
      await send();
      storage.countDelivery("sent");
    } catch (err) {
      storage.countDelivery("failed");
      if (isPerm(err)) storage.removeSub(kind, id);
      console.warn(`[push] ${kind} failed id=${id} key=${hashSecret(key)}`);
      throw err;
    }
  }

  return {
    fcmDeliveryEnabled: messaging !== null,
    deliverWeb(sub: StoredSub, data: PushNotificationData) {
      const k =
        data.type === "recurring_reminder"
          ? `reminder:${data.notifyAtSec}`
          : data.outerEventId;
      const topic = createHash("sha256")
        .update(`${k}:${data.recipientPubkey}`)
        .digest("base64url")
        .slice(0, 32);
      const body = JSON.stringify({
        title: titleOf(data),
        body: bodyOf(data),
        data,
      });
      const { endpoint, expirationTime, keys } = sub;
      const det = webpush.generateRequestDetails(
        { endpoint, expirationTime, keys },
        body,
        { TTL: ttlOf(data), urgency: "normal", topic },
      );
      return track(
        "web",
        sub.id,
        endpoint,
        () => sendWebPushRequest(det),
        isWebPermanent,
      );
    },
    deliverNative(sub: StoredNativeSub, data: PushNotificationData) {
      if (sub.platform === "expo")
        return track(
          "native",
          sub.id,
          sub.token,
          () => sendExpo(sub, data, cfg.expoAccessToken),
          isExpoPerm,
        );
      if (!messaging)
        return Promise.reject(new Error("Native push delivery not configured"));
      const extra =
        data.type === "recurring_reminder"
          ? { notifyAtSec: String(data.notifyAtSec) }
          : {
              createdAt: String(data.createdAt),
              outerEventId: data.outerEventId,
            };
      const { recipientNpub, recipientPubkey, type } = data;
      const d = {
        body: bodyOf(data),
        recipientNpub,
        recipientPubkey,
        title: titleOf(data),
        type,
        ...extra,
      };
      const msg: fb.Message = {
        token: sub.token,
        android: { priority: "high" },
        data: d,
      };
      const send = async () => void (await messaging.send(msg, false));
      return track("native", sub.id, sub.token, send, isFcmPerm);
    },
  };
}
export type PushDelivery = ReturnType<typeof createPushDelivery>;

export function startWorkers(
  cfg: PushServiceConfig,
  storage: PushStorage,
  push: PushDelivery,
) {
  let recipientsKey = "";
  let inFlight: Promise<void> | null = null;
  const deliverAll = async (
    pk: string,
    data: PushNotificationData,
    before?: () => boolean,
  ) => {
    const [web, native] = [storage.webSubs(pk), storage.nativeSubs(pk)];
    if ((!web.length && !native.length) || (before && !before())) return;
    await Promise.allSettled([
      ...web.map((s) => push.deliverWeb(s, data)),
      ...native.map((s) => push.deliverNative(s, data)),
    ]);
  };
  const sub = linkstr.watchPushInbox(
    {
      readRelays: cfg.defaultRelays.map((u) => linkstr.RelayUrl.make(u)),
      recipients: [],
      allowInsecureLocalhost: cfg.allowInsecureLocalhostRelays,
      lookbackSeconds: WRAP_LOOKBACK_SEC,
      onInvalidWrap: (f) => console.warn(`[push] invalid wrap=${f}`),
      onRelayStatus: (e) =>
        console.info(`[push] relay ${e.type} ${new URL(e.relay).host}`),
      onFatal: () => console.error("[push] relay fatal"),
    },
    ({ delivery, wrap }) => {
      if (delivery === "backfill") return;
      const data: PushNotificationData = {
        type: "nostr_inbox",
        outerEventId: wrap.wrapId,
        recipientPubkey: wrap.recipient,
        recipientNpub: linkstr.encodeNpub(wrap.recipient),
        createdAt: wrap.createdAt,
      };
      void deliverAll(wrap.recipient, data, () =>
        storage.recordSeenEvent(wrap.wrapId, Date.now()),
      );
    },
  );
  const syncRecipients = () => {
    const pks = storage.getSubscribedPubkeys();
    if (pks.join() === recipientsKey) return;
    recipientsKey = pks.join();
    sub.setRecipients(pks.filter(linkstr.isPubkey));
  };
  syncRecipients();
  const syncTimer = setInterval(syncRecipients, 10_000);
  const remTimer = setInterval(() => {
    if (inFlight) return;
    inFlight = (async () => {
      const now = Math.floor(Date.now() / 1000);
      for (const r of storage.takeDueReminders(now, now - 3600)) {
        if (!linkstr.isPubkey(r.pubkey)) continue;
        const recipientNpub = linkstr.encodeNpub(r.pubkey);
        await deliverAll(r.pubkey, {
          type: "recurring_reminder",
          recipientPubkey: r.pubkey,
          recipientNpub,
          notifyAtSec: r.notifyAtSec,
        });
      }
    })().finally(() => (inFlight = null));
  }, 15_000);
  return {
    pruneSeen: (now: number) =>
      storage.pruneSeenEvents(now, WRAP_LOOKBACK_SEC * 1000 + 6 * 3600 * 1000),
    async stop() {
      clearInterval(syncTimer);
      clearInterval(remTimer);
      await sub.close();
      await inFlight;
    },
  };
}
