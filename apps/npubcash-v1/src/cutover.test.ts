import { expect, test } from "bun:test";
import { nip19 } from "nostr-tools";
import { buildPlan, type ForkSnapshot } from "./cutover";
import { deriveOutputs } from "./minter";

// BOLT11 spec vectors: 250,000 sat expiring 60 s after 1496314658, and one with no amount or expiry.
const INV =
  "lnbc2500u1pvjluezsp5zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zygspp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypqdq5xysxxatsyp3k7enxv4jsxqzpu9qrsgquk0rl77nj30yxdy8j9vdx85fkpmdla2087ne0xh8nhedh8w27kyke0lp53ut353s06fv3qfegext0eh0ymjpf39tuven09sam30g4vgpfna3rh";
const AMOUNTLESS =
  "lnbc1pvjluezsp5zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zygspp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypqdpl2pkx2ctnv5sxxmmwwd5kgetjypeh2ursdae8g6twvus8g6rfwvs8qun0dfjkxaq9qrsgq357wnc5r2ueh7ck6q93dj32dlqnls087fxdwk8qakdyafkq3yap9us6v52vjjsrvywa6rt52cm9r9zqt8r2t7mlcwspyetp5h2tztugp9lfyql";
const eq = (a: unknown, b: unknown) => expect(a).toEqual(b);
const [alice, bob, op] = ["a", "b", "c"].map((c) => c.repeat(64));
const mint = "https://cashu.cz";
const pf = (amount: number, secret: string) => ({
  id: "00ad268c4d1f5826",
  amount,
  secret,
  C: `02${secret}`,
});
type Q = ForkSnapshot["openQuotes"][number];
const qBase = {
  mint_url: mint,
  mint_pr: INV,
  amount: null,
  zap_request: null,
  has_fork_proofs: false,
};
const q = (id: number, user: string, o: Partial<Q> = {}): Q => ({
  ...qBase,
  id,
  user,
  quote_id: `q${id}`,
  ...o,
});
const cl = (
  id: number,
  user: string,
  a: number,
  s: string,
  tx: number | null,
  qid: string | null,
  m = `${mint}/`,
) => ({
  id,
  user,
  mint_url: m,
  proof: pf(a, s),
  transaction_id: tx,
  quote_id: qid,
});
const snap = (o: Partial<ForkSnapshot> = {}): ForkSnapshot => ({
  users: [
    { pubkey: alice, name: "alice", mint_url: `${mint}/` },
    { pubkey: bob, name: null, mint_url: null },
  ],
  openQuotes: [],
  claims: [],
  revenue: [],
  claimStatuses: ["ready", "inflight", "spent"],
  spentClaimsReoffered: true,
  ...o,
});

test("deriveOutputs is deterministic across keysets and distinct per quote/index", () => {
  const seed = new Uint8Array(32).fill(7);
  const b = (id: string, ks: string) =>
    deriveOutputs(seed, "https://mint.example", id, [1, 4, 8], ks).map(
      (o) => o.blindedMessage.B_,
    );
  eq(b("quote-a", "00aa"), b("quote-a", "00bb"));
  const all = [...b("quote-a", "00aa"), ...b("quote-b", "00aa")];
  eq(new Set(all).size, all.length);
});

test("buildPlan imports open quotes and groups fork/fee proofs", () => {
  const zap = { kind: 9734, tags: [] };
  const bobN = nip19.npubEncode(bob);
  const ln = "https://mint.lnpay.cz/";
  const input = snap({
    openQuotes: [
      q(7, bobN, { mint_url: `${mint}/`, zap_request: zap }),
      q(8, "Alice", { mint_pr: AMOUNTLESS, amount: 21, has_fork_proofs: true }),
    ],
    claims: [
      cl(1, "alice", 2, "a1", 10, "q10"),
      cl(2, "alice", 8, "a2", 10, "q10"),
      cl(3, bobN, 4, "b1", 11, null, ln),
      cl(4, bobN, 1, "b2", null, null, ln),
    ],
    revenue: [
      { quote_id: "fee1", amount: 5000, proof: pf(4096, "f1") },
      { quote_id: "fee1", amount: 5000, proof: pf(904, "f2") },
    ],
  });
  const plan = buildPlan(input, op, mint);
  eq(plan.problems, []);
  const exp = (s: number) =>
    new Date((1496314658 + s) * 1000 + 86_400_000).toISOString();
  const qRows = plan.quotes.map((x) => [
    x.quote_id,
    x.amount,
    x.pubkey,
    x.expires_at,
    x.serialized_zap_request,
    x.fork_has_proofs,
  ]);
  eq(qRows, [
    ["q7", 250_000, bob, exp(60), JSON.stringify(zap), false],
    ["q8", 21, alice, exp(3600), null, true],
  ]);
  const cRows = plan.claims.map((x) => [
    x.mint_url,
    x.quote_id,
    x.pubkey,
    x.amount,
    x.proofs.length,
  ]);
  eq(cRows, [
    [`${mint}/`, "q10", alice, 10, 2],
    [ln, "fork:11", bob, 4, 1],
    [ln, "fork-claim:4", bob, 1, 1],
    [mint, "fee1", op, 5000, 2],
  ]);
});

test("buildPlan reports everything apply must not guess at", () => {
  const input = snap({
    users: [
      { pubkey: alice, name: "alice", mint_url: null },
      { pubkey: bob, name: "ALICE", mint_url: null },
      { pubkey: op, name: "a-b", mint_url: "cashu" },
    ],
    openQuotes: [
      q(1, "carol"),
      q(2, "alice", { mint_pr: "lnbc-garbage", quote_id: null }),
      q(4, "alice", { mint_url: "cashu.cz", amount: 21 }),
    ],
    claims: [
      cl(5, "alice", 1, "x", 3, "q3", mint),
      cl(6, "npub1nonsense", 1, "y", 3, "q3", mint),
    ],
    claimStatuses: ["ready", "withdrawn"],
    spentClaimsReoffered: false,
  });
  eq(buildPlan(input, op, mint).problems, [
    "the fork has not run migration 1794043600000_reoffer-unconfirmed-claims, so its spent rows may hold unspent proofs",
    'l_claims_3 has rows in unknown status "withdrawn"',
    `user ${op}: v3 rejects the name "a-b"`,
    `user ${op}: unreadable mint URL "cashu"`,
    'name "alice" belongs to several users',
    'transaction 1: owner "carol" has no pubkey',
    "transaction 2: unreadable invoice",
    "transaction 2: no cashu quote id",
    "transaction 2: no amount",
    "transaction 4: amount 21 differs from the invoice's 250000",
    'transaction 4: unreadable mint URL "cashu.cz"',
    "transaction 3: proofs of several owners",
  ]);
});
