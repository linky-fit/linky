import { getPublicKey } from "nostr-tools/pure";
import { describe, expect, it } from "vitest";
import { authTemplate } from "../template.js";
import { FakeQueryPool } from "../testing/fakeQueryPool.js";
import {
  AUDIENCE,
  NONCE,
  newKey,
  signLogin,
  wrapAt,
} from "../testing/fixtures.js";
import { receiveLinkauth } from "./receive.js";

const NOW = 1_800_000_000;
const RELAYS = ["wss://relay.shop.example"];
const domainKey = newKey();
const domainPubkey = getPublicKey(domainKey);
const userKey = newKey();

const deliver = (pool: FakeQueryPool) => {
  const assertion = signLogin(userKey, {
    template: authTemplate({ audience: AUDIENCE, nonce: NONCE }),
    createdAt: NOW,
  });
  pool.events.push(wrapAt(assertion, domainPubkey, NOW));
};

const receive = (pool: FakeQueryPool) =>
  receiveLinkauth({
    secretKey: domainKey,
    relays: RELAYS,
    audience: AUDIENCE,
    nonce: NONCE,
    now: NOW,
    pool,
  });

describe("receiveLinkauth", () => {
  it("returns the verified login for a delivered assertion", async () => {
    const pool = new FakeQueryPool();
    deliver(pool);
    expect(await receive(pool)).toEqual({
      ok: true,
      pubkey: getPublicKey(userKey),
      createdAt: NOW,
    });
  });

  it("reports expired for an assertion older than the window that still reached the relay", async () => {
    const pool = new FakeQueryPool();
    const assertion = signLogin(userKey, { createdAt: NOW - 1000 });
    pool.events.push(wrapAt(assertion, domainPubkey, NOW));
    expect(await receive(pool)).toEqual({ ok: false, reason: "expired" });
  });

  it("prefers a valid login over an expired one with the same nonce", async () => {
    const pool = new FakeQueryPool();
    const stale = signLogin(newKey(), { createdAt: NOW - 1000 });
    pool.events.push(wrapAt(stale, domainPubkey, NOW));
    deliver(pool);
    expect(await receive(pool)).toMatchObject({ ok: true });
  });
});
