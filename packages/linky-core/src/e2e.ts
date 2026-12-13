import { MintUrl, operationKeyOf, TokenText } from "@linky-fit/linkshu";
import * as Lsync from "@linky-fit/linksync";
import { Effect } from "effect";
import { nip19 } from "nostr-tools";
import { nowSeconds } from "./utils";
export interface CashuHistory {
  readonly mint: string;
  readonly keysetId: string;
  readonly sends: number;
}
type Mutate = (m: ReadonlyArray<Lsync.Mutation>) => Effect.Effect<void, Error>;
const run = Effect.runPromise;
const HANDED_OUT_PER_SEND = 3;
const INPUTS_PER_SEND = 2;
const SENDS_PER_SHARD = Math.floor(
  170 / (1 + 2 * (HANDED_OUT_PER_SEND + INPUTS_PER_SEND)),
);
export const randomHex = (bytes: number): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
const activeOwner = async (store: Lsync.LinkyStore, scope: Lsync.LinkyScope) =>
  store.shardOwner(scope, await run(store.activeIndex(scope)));
const writeInRotatedShards = async <T>(
  store: Lsync.LinkyStore,
  mutate: Mutate,
  scope: Lsync.LinkyScope,
  items: ReadonlyArray<T>,
  perShard: number,
  build: (item: T, owner: Lsync.Owner) => ReadonlyArray<Lsync.Mutation>,
): Promise<void> => {
  const step = Math.max(1, perShard);
  for (let off = 0; off < items.length; off += step) {
    if (off > 0) await run(store.rotate(scope));
    const owner = await activeOwner(store, scope);
    await run(
      mutate(
        items.slice(off, off + step).flatMap((item) => build(item, owner)),
      ),
    );
  }
};
const spentProof = (
  { mint, keysetId }: CashuHistory,
  owner: Lsync.Owner,
  state: "handedOut" | "available",
  operationId?: string,
): ReadonlyArray<Lsync.Mutation> => {
  const secret = randomHex(32);
  const id = Lsync.cashuProofIdFor(secret);
  const dleq = JSON.stringify({
    e: randomHex(32),
    s: randomHex(32),
    r: randomHex(32),
  });
  return [
    {
      kind: "upsert",
      table: "cashuProof",
      owner,
      row: {
        id,
        mint,
        unit: "sat",
        keysetId,
        amount: 2 ** Math.floor(Math.random() * 10),
        secret,
        c: `02${randomHex(32)}`,
        dleq,
        state,
        ...(operationId === undefined ? {} : { operationId }),
      },
    },
    { kind: "update", table: "cashuProof", owner, row: { id, state: "spent" } },
  ];
};
const pastSend = (
  h: CashuHistory,
  owner: Lsync.Owner,
  createdAtSec: number,
): ReadonlyArray<Lsync.Mutation> => {
  const tokenText = `cashuB${randomHex(300)}`;
  const id = Lsync.cashuOperationIdFor(
    operationKeyOf({
      kind: "send",
      mint: MintUrl.make(h.mint),
      quoteId: null,
      tokenText: TokenText.make(tokenText),
    }),
  );
  return [
    {
      kind: "upsert",
      table: "cashuOperation",
      owner,
      row: {
        id,
        kind: "send",
        status: "done",
        mint: h.mint,
        unit: "sat",
        keysetId: h.keysetId,
        amount: 21,
        counter: 0,
        createdAtSec,
        tokenText,
      },
    },
    ...Array.from({ length: HANDED_OUT_PER_SEND }, () =>
      spentProof(h, owner, "handedOut", id),
    ).flat(),
    ...Array.from({ length: INPUTS_PER_SEND }, () =>
      spentProof(h, owner, "available"),
    ).flat(),
  ];
};
export const seedCashuHistory = async (
  store: Lsync.LinkyStore,
  mutate: Mutate,
  history: CashuHistory,
): Promise<number> => {
  const startSec = nowSeconds() - history.sends * 3600;
  const times = Array.from(
    { length: history.sends },
    (_, i) => startSec + i * 3600,
  );
  await writeInRotatedShards(
    store,
    mutate,
    "cashu",
    times,
    SENDS_PER_SHARD,
    (sec, owner) => pastSend(history, owner, sec),
  );
  return run(store.activeIndex("cashu"));
};
export interface AccountHistoryCounts {
  readonly contacts: number;
  readonly contactShards: number;
  readonly cashuSends: number;
  readonly messages: number;
  readonly chatMessages: number;
  readonly transactions: number;
}
export interface AccountHistory extends AccountHistoryCounts {
  readonly mint: string;
  readonly keysetId: string;
  readonly contactPubkeys?: ReadonlyArray<string> | undefined;
}
export interface SeededAccountSummary {
  readonly shards: Readonly<Record<string, number>>;
  readonly syncOwners: number;
  readonly rows: {
    readonly contacts: number;
    readonly conversations: number;
    readonly messages: number;
    readonly transactions: number;
    readonly cashuOperations: number;
    readonly cashuProofs: number;
  };
}
export const DEFAULT_HEAVY_ACCOUNT: AccountHistoryCounts = {
  contacts: 40,
  contactShards: 4,
  cashuSends: 570,
  messages: 3_000,
  chatMessages: 0,
  transactions: 2_600,
};
export const PHONE_HEAVY_ACCOUNT: AccountHistoryCounts = {
  contacts: 80,
  contactShards: 4,
  cashuSends: 150,
  messages: 1_500,
  chatMessages: 400,
  transactions: 350,
};
export const DEFAULT_SEED_PROOFS = 120;
const TX_STEP_SEC = 7_200;
const TX_METHODS = ["cashu_chat", "lightning_invoice", "cashu"] as const;
export const scaleAccountHistory = (
  base: AccountHistoryCounts,
  scale: number,
): AccountHistoryCounts => {
  if (!Number.isFinite(scale) || scale < 0)
    throw new Error(`scale must be a finite non-negative number, got ${scale}`);
  const sc = (n: number) =>
    n === 0 || scale === 0 ? 0 : Math.max(1, Math.round(n * scale));
  const contacts = sc(base.contacts);
  return {
    contacts,
    contactShards:
      contacts === 0 ? 0 : Math.min(contacts, sc(base.contactShards)),
    cashuSends: sc(base.cashuSends),
    messages: sc(base.messages),
    chatMessages: sc(base.chatMessages),
    transactions: sc(base.transactions),
  };
};
export const SEED_USAGE = `usage: bun run journey seed <device> [options]
  --scale <n>            scale the default profile (default: 1)
  --cashu-sends <n>      past Cashu sends to seed (default: ${PHONE_HEAVY_ACCOUNT.cashuSends})
  --messages <n>         historical chat messages to seed (default: ${PHONE_HEAVY_ACCOUNT.messages})
  --chat-messages <n>    of those, the newest in Heavy contact 1's chat (default: ${PHONE_HEAVY_ACCOUNT.chatMessages})
  --transactions <n>     historical transactions to seed (default: ${PHONE_HEAVY_ACCOUNT.transactions})
  --contacts <n>         contacts to seed (default: ${PHONE_HEAVY_ACCOUNT.contacts})
  --contact-shards <n>   contact shards to spread contacts across (default: ${PHONE_HEAVY_ACCOUNT.contactShards})
  --proofs <n>           spendable proofs minted at the main mint (default: ${DEFAULT_SEED_PROOFS})
  --help                 show this usage`;
export interface ParsedSeedArgs {
  readonly help: boolean;
  readonly counts: AccountHistoryCounts;
  readonly proofs: number;
}
const parseNonNeg = (flag: string, val: string | undefined, int: boolean) => {
  if (val === undefined) throw new Error(`${flag} requires a value`);
  const n = Number(val);
  if (!(int ? Number.isInteger(n) : Number.isFinite(n)) || n < 0) {
    throw new Error(
      `${flag} must be a ${int ? "non-negative integer" : "finite non-negative number"}, got "${val}"`,
    );
  }
  return n;
};
const COUNT_FLAGS: Readonly<Record<string, keyof AccountHistoryCounts>> = {
  "--cashu-sends": "cashuSends",
  "--messages": "messages",
  "--chat-messages": "chatMessages",
  "--transactions": "transactions",
  "--contacts": "contacts",
  "--contact-shards": "contactShards",
};
export const parseSeedArgs = (argv: ReadonlyArray<string>): ParsedSeedArgs => {
  let scale = 1;
  let proofs = DEFAULT_SEED_PROOFS;
  const ov: Partial<Record<keyof AccountHistoryCounts, number>> = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "--help" || arg === "-h")
      return { help: true, counts: PHONE_HEAVY_ACCOUNT, proofs };
    if (arg === "--scale") scale = parseNonNeg(arg, argv[++i], false);
    else if (arg === "--proofs") proofs = parseNonNeg(arg, argv[++i], true);
    else if (arg in COUNT_FLAGS)
      ov[COUNT_FLAGS[arg]!] = parseNonNeg(arg, argv[++i], true);
    else throw new Error(`unknown option: ${arg}`);
  }
  const base = scaleAccountHistory(PHONE_HEAVY_ACCOUNT, scale);
  const contacts = ov.contacts ?? base.contacts;
  const messages = ov.messages ?? base.messages;
  return {
    help: false,
    counts: {
      contacts,
      contactShards:
        contacts === 0
          ? 0
          : Math.max(
              1,
              Math.min(contacts, ov.contactShards ?? base.contactShards),
            ),
      cashuSends: ov.cashuSends ?? base.cashuSends,
      messages,
      chatMessages: Math.min(messages, ov.chatMessages ?? base.chatMessages),
      transactions: ov.transactions ?? base.transactions,
    },
    proofs,
  };
};
const maxMutations = (scope: Lsync.LinkyScope): number => {
  const def = Lsync.linkyScopes[scope];
  if (def.owner !== "shard" || def.rotation === null)
    throw new Error(`scope ${scope} does not rotate`);
  return def.rotation.maxMutations;
};
const buildContacts = (count: number, pubkeys: ReadonlyArray<string> = []) =>
  Array.from({ length: count }, (_, i) => {
    const id = Lsync.ContactId.orThrow(Lsync.createId());
    const pubkey =
      pubkeys[i] ??
      `${(i + 1).toString(16).padStart(16, "0")}${"a1b2c3d4e5f60718".repeat(3)}`;
    return {
      id,
      conversationId: Lsync.directConversationIdFor(id),
      pubkey,
      npub: nip19.npubEncode(pubkey),
      name: `Heavy contact ${i + 1}`,
    };
  });
export const seedAccountHistory = async (
  store: Lsync.LinkyStore,
  mutate: Mutate,
  h: AccountHistory,
): Promise<SeededAccountSummary> => {
  const baseSec = nowSeconds();
  const contacts = buildContacts(h.contacts, h.contactPubkeys);
  if (contacts.length > 0) {
    const targetShards = Math.max(
      1,
      Math.min(h.contactShards, contacts.length),
    );
    await writeInRotatedShards(
      store,
      mutate,
      "contacts",
      contacts,
      Math.min(
        maxMutations("contacts"),
        Math.ceil(contacts.length / targetShards),
      ),
      (c, owner) => [
        {
          kind: "upsert",
          table: "contact",
          owner,
          row: {
            id: c.id,
            name: c.name,
            nameSetByUser: Lsync.sqliteTrue,
            npub: c.npub,
          },
        },
      ],
    );
  }
  let conversationsWritten = 0;
  if (h.messages > 0) {
    const targets = contacts.length > 0 ? contacts : buildContacts(1);
    const startSec = baseSec - h.messages * 60;
    const latestByConv = new Map<string, number>();
    const firstChatFrom = h.messages - h.chatMessages;
    const specs = Array.from({ length: h.messages }, (_, i) => {
      const contact = targets[i >= firstChatFrom ? 0 : i % targets.length]!;
      const createdAtSec = Math.max(1, startSec + i * 60);
      latestByConv.set(contact.conversationId, createdAtSec);
      return { i, contact, createdAtSec };
    });
    await writeInRotatedShards(
      store,
      mutate,
      "messages",
      specs,
      Math.max(1, maxMutations("messages") - 10),
      ({ i, contact, createdAtSec }, owner) => [
        {
          kind: "upsert",
          table: "message",
          owner,
          row: {
            id: Lsync.createId(),
            conversationId: contact.conversationId,
            direction: i % 2 === 0 ? "in" : "out",
            content: `Historical message #${i + 1} for heavy Evolu shard testing`,
            wrapId: randomHex(32),
            rumorId: randomHex(32),
            pubkey: contact.pubkey,
            createdAtSec,
            status: "sent",
          },
        },
      ],
    );
    const convs = contacts.filter((c) => latestByConv.has(c.conversationId));
    if (convs.length > 0) {
      const owner = await activeOwner(store, "messages");
      await run(
        mutate(
          convs.map((c) => ({
            kind: "upsert",
            table: "conversation",
            owner,
            row: {
              id: c.conversationId,
              kind: "direct",
              contactId: c.id,
              lastSeenAtSec: latestByConv.get(c.conversationId) ?? baseSec,
            },
          })),
        ),
      );
      conversationsWritten = convs.length;
    }
  }
  if (h.transactions > 0) {
    const startSec = baseSec - h.transactions * TX_STEP_SEC;
    const specs = Array.from({ length: h.transactions }, (_, i) => ({
      i,
      createdAtSec: Math.max(1, startSec + i * TX_STEP_SEC),
    }));
    await writeInRotatedShards(
      store,
      mutate,
      "transactions",
      specs,
      Math.max(1, maxMutations("transactions") - 20),
      ({ i, createdAtSec }, owner) => {
        const method = TX_METHODS[i % TX_METHODS.length] ?? "cashu";
        const contact =
          method === "cashu_chat" && contacts.length > 0
            ? contacts[i % contacts.length]
            : undefined;
        return [
          {
            kind: "upsert",
            table: "transaction",
            owner,
            row: {
              id: Lsync.createId(),
              createdAtSec,
              direction: i % 2 === 0 ? "out" : "in",
              status: "ok",
              amount: 21 + (i % 500),
              method,
              note: `Historical payment #${i + 1}`,
              ...(contact === undefined ? {} : { contactId: contact.id }),
              mint: h.mint,
              unit: "sat",
            },
          },
        ];
      },
    );
  }
  if (h.cashuSends > 0) {
    await seedCashuHistory(store, mutate, {
      mint: h.mint,
      keysetId: h.keysetId,
      sends: h.cashuSends,
    });
  }
  const [cI, mI, tI, caI, owners] = await Promise.all([
    run(store.activeIndex("contacts")),
    run(store.activeIndex("messages")),
    run(store.activeIndex("transactions")),
    run(store.activeIndex("cashu")),
    run(store.syncOwners()),
  ]);
  return {
    shards: {
      contacts: cI + 1,
      messages: mI + 1,
      transactions: tI + 1,
      cashu: caI + 1,
    },
    syncOwners: owners.length,
    rows: {
      contacts: contacts.length,
      conversations: conversationsWritten,
      messages: h.messages,
      transactions: h.transactions,
      cashuOperations: h.cashuSends,
      cashuProofs: h.cashuSends * 5,
    },
  };
};
