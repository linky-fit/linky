import { getDecodedToken } from "@cashu/cashu-ts";
import * as ls from "@linky-fit/linkshu";
import { Schema as S } from "effect";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as nt from "nostr-tools";
import { unwrapEvent, wrapEvent } from "nostr-tools/nip17";
import { Relay } from "nostr-tools/relay";

const USAGE =
  "usage: bun run journey wallet <name> balance|topup|send|receive|melt|pay-request|request|whoami ...";
const env = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`${k} not set; run through bun run journey`);
  return v;
};
const [name, cmd, ...args] = process.argv.slice(2);
if (!name || !cmd) {
  console.error(USAGE);
  process.exit(1);
}
const [relayUrl, mainMint, repoRoot] = [
  env("LINKY_JOURNEY_NOSTR_RELAY_URL"),
  env("LINKSHU_MINT_URL"),
  env("LINKY_JOURNEY_ROOT"),
];
const dir = join(env("LINKY_JOURNEY_HOME"), "wallets", name);
mkdirSync(dir, { recursive: true });
const keyFile = join(dir, "nostr.key.hex");
if (!existsSync(keyFile))
  writeFileSync(keyFile, Buffer.from(nt.generateSecretKey()).toString("hex"), {
    mode: 0o600,
  });
const sk = Uint8Array.from(
  Buffer.from(readFileSync(keyFile, "utf8").trim(), "hex"),
);
const pubkey = nt.getPublicKey(sk);
const nprofile = nt.nip19.nprofileEncode({ pubkey, relays: [relayUrl] });
const cli = (mint: string, ...a: string[]) => {
  const r = spawnSync(
    "bun",
    [
      "apps/linkshu-cli/src/index.ts",
      "--data-dir",
      join(dir, "cashu"),
      "--mint",
      mint,
      ...a,
    ],
    { cwd: repoRoot, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
  );
  if (r.status !== 0) throw new Error(`linkshu ${a.join(" ")} failed`);
  return r.stdout.trim();
};
const fi = args.indexOf("--mint");
const mint = fi < 0 ? mainMint : (args[fi + 1] ?? mainMint);
const ops = fi < 0 ? args : args.filter((_, i) => i < fi || i > fi + 1);
if (cmd === "whoami") {
  console.log(JSON.stringify({ npub: nt.nip19.npubEncode(pubkey), nprofile }));
} else if (["balance", "topup", "send", "receive", "melt"].includes(cmd)) {
  console.log(cli(mint, cmd, ...ops));
} else if (cmd === "pay-request") {
  const req = ls.decodePaymentRequest(ops[0] ?? "");
  const tr = req?.transports.find((t) => t.type === "nostr");
  if (!req || !tr) throw new Error("not a creqA nostr request");
  const rec = nt.nip19.decode(tr.target);
  if (rec.type !== "nprofile") throw new Error("not an nprofile target");
  const amount = Number(ops[1] ?? req.amount);
  if (!amount) throw new Error("request names no amount; pass one");
  const m = req.mints[0] ?? mainMint;
  const tok = cli(m, "send", String(amount)).split("\n").at(-1) ?? "";
  const KS = S.Struct({ keysets: S.Array(S.Struct({ id: S.String })) });
  const { keysets } = S.decodeUnknownSync(KS)(
    await (await fetch(`${m}/v1/keysets`)).json(),
  );
  const dec = getDecodedToken(
    tok,
    keysets.map((k) => k.id),
  );
  const payload = ls.encodePaymentRequestPayload({
    id: req.id,
    mint: dec.mint,
    unit: dec.unit ?? "sat",
    proofs: dec.proofs.map(({ id, amount: a, secret, C }) => ({
      id,
      amount: Number(a),
      secret,
      C,
    })),
  });
  const relay = await Relay.connect(relayUrl);
  await relay.publish(wrapEvent(sk, { publicKey: rec.data.pubkey }, payload));
  relay.close();
  console.log(`sent ${amount} sat for request ${req.id ?? "(no id)"}`);
} else if (cmd === "request") {
  const requestId = ls.PaymentRequestId.make(crypto.randomUUID().slice(0, 8));
  console.log(
    ls.encodeNostrPaymentRequest({
      amount: Number(ops[0]),
      mintUrls: [mainMint],
      recipientNprofile: nprofile,
      requestId,
      description: ops[1] ?? null,
    }),
  );
  const relay = await Relay.connect(relayUrl);
  const since = Math.floor(Date.now() / 1000) - 3 * 24 * 3600;
  relay.subscribe([{ kinds: [1059], "#p": [pubkey], since }], {
    onevent: (wrap) => {
      const content = unwrapEvent(wrap, sk).content;
      const pay = ls.decodePaymentRequestPayload(content);
      if (pay?.requestId !== requestId) return;
      console.log(cli(pay.mint, "receive", content));
      relay.close();
      process.exit(0);
    },
  });
} else {
  console.error(USAGE);
  process.exit(1);
}
