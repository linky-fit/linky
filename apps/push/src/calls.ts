import { sign } from "node:crypto";
import { connect } from "node:http2";
import type { PushServiceConfig } from "./config";
import type { readCall } from "./guards";
import { sendExpoPushMessage } from "./push";

export class RefusedCall extends Error {}
export class ExpiredVoipToken extends RefusedCall {}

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

export interface CallDevice {
  token: string;
  voipToken: string | null;
  bundle: string | null;
  sandbox: number | null;
}

export function callDestination(
  config: APNs,
  device: Pick<CallDevice, "bundle" | "sandbox">,
) {
  const sandbox = Boolean(device.sandbox ?? config.sandbox);
  return {
    sandbox,
    host: sandbox
      ? "https://api.sandbox.push.apple.com"
      : "https://api.push.apple.com",
    topic: (device.bundle ?? config.bundle) + ".voip",
  };
}

async function voip(config: APNs, device: CallDevice, data: Wake) {
  const authorization = "bearer " + bearer(config);
  const { host, topic, sandbox } = callDestination(config, device);
  const session = connect(host);
  try {
    await new Promise<void>((resolve, reject) => {
      session.on("error", reject);
      session.setTimeout(5000, () => reject(new Error("APNs timeout")));
      const request = session.request({
        ":method": "POST",
        ":path": "/3/device/" + device.voipToken,
        "apns-topic": topic,
        "apns-push-type": "voip",
        "apns-priority": "10",
        "apns-expiration": "0",
        authorization,
      });
      request.on("error", reject);
      request.on("response", (headers) => {
        const status = headers[":status"];
        if (status === 200) return resolve();
        let body = "";
        request.setEncoding("utf8");
        request.on("data", (chunk: string) => {
          body += chunk;
        });
        request.on("end", () => {
          const reason =
            /"reason"\s*:\s*"([A-Za-z]{1,48})"/.exec(body)?.[1] ?? "other";
          console.warn(
            `[push] APNs call refused status=${status} reason=${reason} topic=${topic} sandbox=${sandbox}`,
          );
          reject(
            status === 410
              ? new ExpiredVoipToken()
              : new RefusedCall("APNs refused call"),
          );
        });
      });
      request.end(JSON.stringify({ aps: {}, ...data }));
    });
  } finally {
    session.destroy();
  }
}

export async function deliverCall(
  config: PushServiceConfig,
  device: CallDevice,
  data: Wake,
) {
  if (device.voipToken) {
    if (!config.apns) throw new Error("APNs unavailable");
    return voip(config.apns, device, data);
  }
  const ticket = await sendExpoPushMessage(
    { to: device.token, priority: "high", expiration: data.expiresAt, data },
    config.expoAccessToken,
  );
  if (ticket.status !== "ok") throw new Error("Expo refused call");
}
