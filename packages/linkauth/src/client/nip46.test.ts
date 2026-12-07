import { getPublicKey } from "nostr-tools/pure";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { verifyLinkauth } from "../server/index.js";
import { authTemplate } from "../template.js";
import { connectFakeSigner, FakeRelayPool } from "../testing/fakeRelay.js";
import type { SignerBehavior } from "../testing/fakeRelay.js";
import { AUDIENCE, NONCE, newKey } from "../testing/fixtures.js";
import { LinkauthError } from "./error.js";
import { connectNip46 } from "./nip46.js";
import type { Nip46LoginOptions } from "./nip46.js";

const RELAYS: Nip46LoginOptions["relays"] = [
  "wss://relay.one",
  "wss://relay.two",
];

const setup = (options: Partial<Nip46LoginOptions> = {}) => {
  const pool = new FakeRelayPool();
  const login = connectNip46({
    audience: AUDIENCE,
    nonce: NONCE,
    name: "Shop",
    relays: RELAYS,
    pool,
    ...options,
  });
  return { pool, login };
};

const pair = (
  pool: FakeRelayPool,
  uri: string,
  behavior: SignerBehavior,
  secret?: string,
) => {
  const userKey = newKey();
  const signer = connectFakeSigner(pool, uri, {
    userKey,
    signerKey: newKey(),
    behavior,
    ...(secret === undefined ? {} : { secret }),
  });
  return { userKey, signer };
};

const failure = async <T>(promise: Promise<T>): Promise<LinkauthError> => {
  const error = await promise.then(
    () => null,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(LinkauthError);
  if (!(error instanceof LinkauthError)) throw new Error("unreachable");
  return error;
};

describe("connectNip46", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("pairs, signs and resolves with an assertion the server accepts", async () => {
    const { pool, login } = setup();
    const { userKey } = pair(pool, login.uri, { mode: "sign" });
    const assertion = await login.assertion;
    expect(
      verifyLinkauth(assertion, { audience: AUDIENCE, nonce: NONCE }),
    ).toEqual({
      ok: true,
      pubkey: getPublicKey(userKey),
      createdAt: assertion.created_at,
    });
    expect(pool.openSubscriptions).toBe(1);
  });

  it("asks for the canonical template under the sign_event permission", async () => {
    const { pool, login } = setup({ image: "https://shop.example/logo.png" });
    const { signer } = pair(pool, login.uri, { mode: "sign" });
    await login.assertion;
    expect(signer.signRequests).toBe(1);
    const link = new URL(login.uri);
    expect(link.protocol).toBe("nostrconnect:");
    expect(link.searchParams.getAll("relay")).toEqual(RELAYS);
    expect(link.searchParams.get("perms")).toBe("sign_event:24139");
    expect(link.searchParams.get("url")).toBe(AUDIENCE);
    expect(link.searchParams.get("name")).toBe("Shop");
    expect(link.searchParams.get("image")).toBe(
      "https://shop.example/logo.png",
    );
    expect(link.searchParams.get("secret")).toMatch(/^[0-9a-f]{32}$/);
  });

  it.each([
    [
      "another nonce",
      () => authTemplate({ audience: AUDIENCE, nonce: "m".repeat(43) }),
    ],
    [
      "another audience",
      () => authTemplate({ audience: "https://evil.example", nonce: NONCE }),
    ],
    [
      "an extra tag",
      (template: ReturnType<typeof authTemplate>) => ({
        ...template,
        tags: [...template.tags, ["u", "https://shop.example/wallet"]],
      }),
    ],
  ])("rejects a signer that returns %s", async (_name, template) => {
    const { pool, login } = setup();
    pair(pool, login.uri, { mode: "sign", template });
    expect((await failure(login.assertion)).code).toBe("refused");
    expect(pool.openSubscriptions).toBe(1); // only the fake signer's own
  });

  it("ignores an ack that does not carry the secret", async () => {
    const { pool, login } = setup();
    const { signer } = pair(pool, login.uri, { mode: "sign" }, "f".repeat(32));
    const result = failure(login.assertion);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect((await result).code).toBe("timeout");
    expect(signer.signRequests).toBe(0);
  });
});
