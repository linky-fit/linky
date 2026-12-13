import assert from "node:assert/strict";
import {
  Amount,
  PaymentRequest,
  PaymentRequestTransportType as TrType,
  type Proof,
} from "@cashu/cashu-ts";
import { Schema as S } from "effect";
import * as nt from "nostr-tools";
import { unwrapEvent, wrapEvent } from "nostr-tools/nip59";
import { SimplePool } from "nostr-tools/pool";
import {
  fundProofs,
  loadMintWallet,
} from "../../../../packages/linkshu/tests/integration/helpers";
import { startSwitchableRelay } from "../helpers";

const sum = (ps: Proof[]) => ps.reduce((s, p) => s + Number(p.amount), 0);
const Payload = S.Struct({
  id: S.optional(S.String),
  memo: S.optional(S.String),
  mint: S.String,
  unit: S.String,
  proofs: S.Array(
    S.Struct({
      amount: S.Number,
      id: S.String,
      C: S.String,
      secret: S.String,
    }),
  ),
});

export class ExternalWallet {
  readonly secretKey = nt.generateSecretKey();
  readonly pubkey = nt.getPublicKey(this.secretKey);
  readonly inbox: Array<{ content: string; wrapId: string }> = [];
  readonly errors: string[] = [];
  readonly pool = new SimplePool();
  private sub?: ReturnType<SimplePool["subscribeMany"]>;
  private proxy?: Awaited<ReturnType<typeof startSwitchableRelay>>;
  relayUrl = "";

  async start(stackRelay: string) {
    this.proxy = await startSwitchableRelay(stackRelay);
    this.relayUrl = this.proxy.url;
    await new Promise<void>((oneose) => {
      this.sub = this.pool.subscribeMany(
        [this.relayUrl],
        { kinds: [1059], "#p": [this.pubkey] },
        {
          oneose,
          onevent: (ev) => {
            try {
              assert(ev.kind === 1059 && nt.verifyEvent(ev));
              const r = unwrapEvent(ev, this.secretKey);
              if (r.kind !== 14) return;
              assert(
                r.id === nt.getEventHash(r) &&
                  r.tags.some((t) => t[0] === "p" && t[1] === this.pubkey),
              );
              this.inbox.push({ content: r.content, wrapId: ev.id });
            } catch (e) {
              this.errors.push(String(e));
            }
          },
        },
      );
    });
  }
  request(o: { amount: number; mints: string[] }) {
    const target = nt.nip19.nprofileEncode({
      pubkey: this.pubkey,
      relays: [this.relayUrl],
    });
    return new PaymentRequest(
      [{ type: TrType.NOSTR, target, tags: [["n", "17"]] }],
      crypto.randomUUID(),
      o.amount,
      "sat",
      o.mints,
      "External wallet interoperability",
      true,
    ).toEncodedCreqA();
  }
  decodeLinkyRequest(
    text: string,
    exp: { amount: number; pubkey: string; mints: string[]; relay: string },
  ) {
    assert(text.startsWith("creqA"));
    const req = PaymentRequest.fromEncodedRequest(text);
    const raw = req.toRawRequest();
    assert(
      typeof raw.i === "string" &&
        raw.i.length > 0 &&
        Number(raw.a) === exp.amount &&
        raw.u === "sat" &&
        raw.s === true &&
        raw.t?.length === 1 &&
        new Set(raw.m).size === raw.m?.length,
    );
    assert.deepEqual(raw.m, exp.mints);
    const tr = req.getTransport(TrType.NOSTR);
    assert(tr?.tags?.some((t) => t[0] === "n" && t.includes("17")));
    const tgt = nt.nip19.decode(tr.target);
    assert(
      tgt.type === "nprofile" &&
        tgt.data.pubkey === exp.pubkey &&
        tgt.data.relays?.includes(exp.relay),
    );
    return req;
  }
  async validateAndRedeem(text: string, encoded: string, amount: number) {
    const req = PaymentRequest.fromEncodedRequest(encoded);
    const raw: unknown = JSON.parse(text);
    assert(
      raw &&
        typeof raw === "object" &&
        Object.keys(raw).every((k) =>
          ["id", "memo", "mint", "unit", "proofs"].includes(k),
        ),
    );
    const b = S.decodeUnknownSync(Payload)(raw);
    assert(
      b.id === req.id &&
        b.unit === req.unit &&
        (!req.mints?.length || req.mints.includes(b.mint)) &&
        b.proofs.length > 0,
    );
    const proofs: Proof[] = b.proofs.map((p) => {
      assert(
        Number.isSafeInteger(p.amount) &&
          p.amount > 0 &&
          /^[0-9a-f]+$/i.test(p.id) &&
          /^(02|03)[0-9a-f]{64}$/i.test(p.C) &&
          p.secret.length > 0,
      );
      return {
        id: p.id,
        C: p.C,
        secret: p.secret,
        amount: Amount.from(p.amount),
      };
    });
    const face = sum(proofs);
    assert(face >= amount);
    const w = await loadMintWallet(b.mint);
    const fee = Number(w.getFeesForProofs(proofs));
    const redeemed = sum(
      await w.receive(proofs, undefined, { type: "random" }),
    );
    assert.equal(redeemed, face - fee);
    return { payload: b, face, fee, redeemed, mint: b.mint };
  }
  async sendText(pubkey: string, relays: string[], content: string) {
    assert(relays.length > 0);
    const ev = {
      kind: 14,
      created_at: Math.floor(Date.now() / 1000),
      tags: [["p", pubkey]],
      content,
    };
    await Promise.all(
      this.pool.publish(relays, wrapEvent(ev, this.secretKey, pubkey)),
    );
  }
  async pay(req: PaymentRequest, id = req.id) {
    const mint = req.mints?.[0];
    assert(mint);
    const w = await loadMintWallet(mint);
    const amt = Number(req.amount);
    let ps = await fundProofs(amt + 1, mint);
    while (sum(ps) - Number(w.getFeesForProofs(ps)) < amt)
      ps = await fundProofs(sum(ps) + 1, mint);
    const tr = req.getTransport(TrType.NOSTR);
    assert(tr);
    const tgt = nt.nip19.decode(tr.target);
    assert.equal(tgt.type, "nprofile");
    const proofs = ps.map((p) => ({ ...p, amount: Number(p.amount) }));
    await this.sendText(
      tgt.data.pubkey,
      tgt.data.relays ?? [],
      JSON.stringify({ id, mint, unit: "sat", proofs }),
    );
    return sum(ps) - Number(w.getFeesForProofs(ps));
  }
  async close() {
    this.sub?.close();
    this.pool.destroy();
    await this.proxy?.close();
  }
}
