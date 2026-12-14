import { sign } from "node:crypto";
import { connect } from "node:http2";
import type { PushServiceConfig } from "./config";
import type { readCall } from "./guards";
import { sendExpoPushMessage } from "./push";

export class ExpiredVoipToken extends Error {}

type APNs = NonNullable<PushServiceConfig["apns"]>;
type Wake = ReturnType<typeof readCall>["data"];
const encode = (value: object) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

let cached: { config: APNs; until: number; jwt: string } | undefined;
function bearer(config: APNs) {
  const now = Math.floor(Date.now() / 1000);
  if (cached?.config === config && now < cached.until) return cached.jwt;
  const input =
    encode({ alg: "ES256", kid: config.keyId }) +
    "." +
    encode({ iss: config.team, iat: now });
  const signature = sign("sha256", Buffer.from(input), {
    key: config.key,
    dsaEncoding: "ieee-p1363",
  });
  const jwt = input + "." + signature.toString("base64url");
  cached = { config, until: now + 3000, jwt };
  return jwt;
}

async function voip(config: APNs, token: string, data: Wake) {
  const authorization = "bearer " + bearer(config);
  const session = connect(
    config.sandbox
      ? "https://api.sandbox.push.apple.com"
      : "https://api.push.apple.com",
  );
  try {
    await new Promise<void>((resolve, reject) => {
      session.on("error", reject);
      session.setTimeout(5000, () => reject(new Error("APNs timeout")));
      const request = session.request({
        ":method": "POST",
        ":path": "/3/device/" + token,
        "apns-topic": config.bundle + ".voip",
        "apns-push-type": "voip",
        "apns-priority": "10",
        "apns-expiration": "0",
        authorization,
      });
      request.on("error", reject);
      request.on("response", (headers) => {
        if (headers[":status"] === 200) resolve();
        else if (headers[":status"] === 410) reject(new ExpiredVoipToken());
        else reject(new Error("APNs refused call"));
      });
      request.end(JSON.stringify({ aps: {}, ...data }));
    });
  } finally {
    session.destroy();
  }
}

export async function deliverCall(
  config: PushServiceConfig,
  device: { token: string; voipToken: string | null },
  data: Wake,
) {
  if (device.voipToken) {
    if (!config.apns) throw new Error("APNs unavailable");
    return voip(config.apns, device.voipToken, data);
  }
  const ticket = await sendExpoPushMessage(
    { to: device.token, priority: "high", ttl: 0, data },
    config.expoAccessToken,
  );
  if (ticket.status !== "ok") throw new Error("Expo refused call");
}
