import { authTemplate } from "@linky-fit/linkauth";
import { wrapAssertion } from "@linky-fit/linkauth/signer";
import type { Event } from "nostr-tools";
import {
  finalizeEvent,
  generateSecretKey,
  getPublicKey,
} from "nostr-tools/pure";
import { bytesToHex } from "nostr-tools/utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import challenge from "./demo-auth/challenge.js";
import { createReceiveHandler } from "./demo-auth/receive.js";
import verify from "./demo-auth/verify.js";
import linkauthDocument from "./linkauth.js";
import { signedNonce, type DemoAuthRequest } from "./_demoAuth.js";
import type { ApiResponse } from "./_npubcash.js";

const LOCAL = "localhost:5180";
const ORIGIN = `http://${LOCAL}`;
const [rKey, key] = [generateSecretKey(), generateSecretKey()];

interface Sent {
  status: number;
  body: Record<string, unknown>;
  headers: Record<string, string>;
}
const run = async (
  fn: (req: DemoAuthRequest, res: ApiResponse) => unknown,
  req: DemoAuthRequest,
): Promise<Sent> => {
  const s: Sent = { status: 0, body: {}, headers: {} };
  await fn(req, {
    setHeader: (n, v) => void (s.headers[n] = v),
    status: (code) => ({
      json: (b) => void ((s.status = code), (s.body = b)),
      send: () => void (s.status = code),
    }),
  });
  return s;
};
const issue = (host = LOCAL) =>
  run(challenge, { method: "GET", headers: { host } });
const cookieOf = (s: Sent) =>
  (s.headers["Set-Cookie"] ?? "").split(";")[0] ?? "";
const nowSec = () => Math.floor(Date.now() / 1000);
const signedFor = (audience: string, nonce: string, createdAt = nowSec()) =>
  structuredClone(
    finalizeEvent(
      { ...authTemplate({ audience, nonce }), created_at: createdAt },
      key,
    ),
  );
const hdrs = (host: string, cookie: string | null) => ({
  host,
  ...(cookie === null ? {} : { cookie }),
});
const submit = (assertion: unknown, cookie: string | null, host = LOCAL) =>
  run(verify, {
    method: "POST",
    headers: hdrs(host, cookie),
    body: { assertion },
  });

beforeEach(() => {
  vi.stubEnv("LINKY_DEMO_AUTH_SECRET_KEY", bytesToHex(rKey));
  for (const n of "LINKY_DEMO_AUTH_RELAYS LINKY_DEMO_AUTH_AUDIENCE VERCEL_ENV VERCEL_URL".split(
    " ",
  ))
    vi.stubEnv(n, undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("demo auth challenge", () => {
  it("returns a fresh nonce and stores it in a short-lived HttpOnly cookie", async () => {
    const [a, b] = [await issue(), await issue()];
    expect([a.status, a.headers["Cache-Control"]]).toEqual([200, "no-store"]);
    expect(a.body.nonce).not.toBe(b.body.nonce);
    expect(a.headers["Set-Cookie"]).toBe(
      `linky_demo_auth_nonce=${signedNonce(rKey, String(a.body.nonce))}; Path=/api/demo-auth; Max-Age=300; HttpOnly; SameSite=Lax`,
    );
  });

  it("marks the cookie Secure everywhere but on a loopback host", async () => {
    expect((await issue("linky.fit")).headers["Set-Cookie"]).toContain(
      "; Secure",
    );
  });
});

describe("demo auth verify", () => {
  it("accepts an assertion for this origin and clears the cookie", async () => {
    const ch = await issue();
    const s = await submit(
      signedFor(ORIGIN, String(ch.body.nonce)),
      cookieOf(ch),
    );
    expect(s.status).toBe(200);
    expect(s.body.pubkey).toMatch(/^[0-9a-f]{64}$/u);
    expect(s.headers["Set-Cookie"]).toContain("Max-Age=0");
  });

  const n43 = "n".repeat(43);
  it.each([
    ["unsigned", `linky_demo_auth_nonce=${n43}`],
    [
      "signed with another key",
      `linky_demo_auth_nonce=${signedNonce(generateSecretKey(), n43)}`,
    ],
    [
      "signed for another nonce",
      `linky_demo_auth_nonce=${"m".repeat(43)}.${signedNonce(rKey, n43).split(".")[1]}`,
    ],
  ])("rejects a %s nonce cookie", async (_, cookie) => {
    const s = await submit(signedFor(ORIGIN, n43), cookie);
    expect([s.status, s.headers["Set-Cookie"]]).toEqual([401, undefined]);
  });

  it("rejects a NIP-98 HTTP auth event", async () => {
    const ch = await issue();
    const foreign = structuredClone(
      finalizeEvent(
        {
          kind: 27235,
          tags: [
            ["u", `${ORIGIN}/api/demo-auth/verify`],
            ["method", "POST"],
            ["nonce", String(ch.body.nonce)],
          ],
          content: "",
          created_at: nowSec(),
        },
        key,
      ),
    );
    expect((await submit(foreign, cookieOf(ch))).status).toBe(401);
    expect(console.warn).toHaveBeenCalledWith(
      "demo login rejected",
      "wrong-kind",
    );
  });

  it("rejects an assertion for the Host header's origin on a public host", async () => {
    const ch = await issue("evil.example");
    expect(
      (
        await submit(
          signedFor("https://evil.example", String(ch.body.nonce)),
          cookieOf(ch),
          "evil.example",
        )
      ).status,
    ).toBe(401);
  });

  it("binds to the Vercel preview host on a preview deployment only", async () => {
    const host = "linky-site-git-demo.vercel.app";
    const loginAt = async () => {
      const ch = await issue(host);
      return (
        await submit(
          signedFor(`https://${host}`, String(ch.body.nonce)),
          cookieOf(ch),
          host,
        )
      ).status;
    };
    vi.stubEnv("VERCEL_URL", host);
    expect(await loginAt()).toBe(401);
    vi.stubEnv("VERCEL_ENV", "preview");
    expect(await loginAt()).toBe(200);
  });
});

describe("demo auth domain document", () => {
  it("keeps at most five relays and only those the document accepts", async () => {
    vi.stubEnv(
      "LINKY_DEMO_AUTH_RELAYS",
      "https://web.example,ws://insecure.example,wss://a.example,wss://user:pw@b.example,wss://c.example,wss://d.example,wss://e.example,wss://f.example,wss://g.example",
    );
    vi.stubEnv("LINKY_DEMO_AUTH_AUDIENCE", "https://preview.example");
    const s = await run(linkauthDocument, {
      method: "GET",
      headers: { host: "preview.example" },
    });
    expect(s.status).toBe(200);
    expect(s.body.relays).toEqual(
      ["a", "c", "d", "e", "f"].map((x) => `wss://${x}.example`),
    );
  });
});

describe("demo auth receive", () => {
  const delivered: Event[] = [];
  const receive = (cookie: string | null, host = LOCAL) =>
    run(createReceiveHandler({ querySync: () => Promise.resolve(delivered) }), {
      method: "POST",
      headers: hdrs(host, cookie),
    });
  const deliver = (audience: string, nonce: string, createdAt?: number) =>
    delivered.push(
      wrapAssertion(signedFor(audience, nonce, createdAt), getPublicKey(rKey)),
    );

  beforeEach(() => {
    delivered.length = 0;
  });

  it("verifies a delivered login and clears the cookie", async () => {
    const ch = await issue();
    deliver(ORIGIN, String(ch.body.nonce));
    const s = await receive(cookieOf(ch));
    expect([s.status, s.body.pubkey]).toEqual([200, getPublicKey(key)]);
    expect(s.headers["Set-Cookie"]).toContain("Max-Age=0");
  });

  it("ignores a login for another nonce", async () => {
    const ch = await issue();
    deliver(ORIGIN, "x".repeat(43));
    expect((await receive(cookieOf(ch))).status).toBe(202);
  });

  it("rejects an expired login", async () => {
    const ch = await issue();
    deliver(ORIGIN, String(ch.body.nonce), nowSec() - 3600);
    expect((await receive(cookieOf(ch))).status).toBe(401);
    expect(console.warn).toHaveBeenCalledWith("demo login rejected", "expired");
  });

  it("rejects a request without a valid nonce cookie before asking any relay", async () => {
    const querySync = vi.fn(() => Promise.resolve([]));
    for (const cookie of [null, `linky_demo_auth_nonce=${"n".repeat(43)}`]) {
      const s = await run(createReceiveHandler({ querySync }), {
        method: "POST",
        headers: hdrs(LOCAL, cookie),
      });
      expect([s.status, s.headers["Set-Cookie"]]).toEqual([401, undefined]);
    }
    expect(querySync).not.toHaveBeenCalled();
  });
});
