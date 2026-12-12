import {
  ContactId,
  createId,
  directConversationIdFor,
  linkyScopes,
  sqliteTrue,
  type LinkyScope,
  type LinkyStore,
  type Mutation,
  type Owner,
} from "@linky-fit/linksync";
import { Effect } from "effect";
import { nip19 } from "nostr-tools";
import { nowSeconds } from "../utils/time";
import { randomHex, seedCashuHistory } from "./seedCashuHistory";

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
const TRANSACTION_SPACING_SEC = 2 * 60 * 60;
const TRANSACTION_METHODS = [
  "cashu_chat",
  "lightning_invoice",
  "cashu",
] as const;

export const scaleAccountHistory = (
  base: AccountHistoryCounts,
  scale: number,
): AccountHistoryCounts => {
  if (!Number.isFinite(scale) || scale < 0) {
    throw new Error(`scale must be a finite non-negative number, got ${scale}`);
  }
  const scaled = (n: number) =>
    n === 0 || scale === 0 ? 0 : Math.max(1, Math.round(n * scale));
  const contacts = scaled(base.contacts);
  return {
    contacts,
    contactShards:
      contacts === 0 ? 0 : Math.min(contacts, scaled(base.contactShards)),
    cashuSends: scaled(base.cashuSends),
    messages: scaled(base.messages),
    chatMessages: scaled(base.chatMessages),
    transactions: scaled(base.transactions),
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

const parseNonNegative = (
  flag: string,
  value: string | undefined,
  integer: boolean,
): number => {
  if (value === undefined) throw new Error(`${flag} requires a value`);
  const parsed = Number(value);
  const valid = integer
    ? Number.isInteger(parsed) && parsed >= 0
    : Number.isFinite(parsed) && parsed >= 0;
  if (!valid) {
    throw new Error(
      `${flag} must be a ${integer ? "non-negative integer" : "finite non-negative number"}, got "${value}"`,
    );
  }
  return parsed;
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
  const overrides: Partial<Record<keyof AccountHistoryCounts, number>> = {};

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "--help" || arg === "-h") {
      return { help: true, counts: PHONE_HEAVY_ACCOUNT, proofs };
    }
    if (arg === "--scale") {
      scale = parseNonNegative(arg, argv[++i], false);
    } else if (arg === "--proofs") {
      proofs = parseNonNegative(arg, argv[++i], true);
    } else if (arg in COUNT_FLAGS) {
      overrides[COUNT_FLAGS[arg]!] = parseNonNegative(arg, argv[++i], true);
    } else {
      throw new Error(`unknown option: ${arg}`);
    }
  }

  const base = scaleAccountHistory(PHONE_HEAVY_ACCOUNT, scale);
  const contacts = overrides.contacts ?? base.contacts;
  const messages = overrides.messages ?? base.messages;
  return {
    help: false,
    counts: {
      contacts,
      contactShards:
        contacts === 0
          ? 0
          : Math.max(
              1,
              Math.min(contacts, overrides.contactShards ?? base.contactShards),
            ),
      cashuSends: overrides.cashuSends ?? base.cashuSends,
      messages,
      chatMessages: Math.min(
        messages,
        overrides.chatMessages ?? base.chatMessages,
      ),
      transactions: overrides.transactions ?? base.transactions,
    },
    proofs,
  };
};

const deterministicPubkeyHex = (index: number): string =>
  `${(index + 1).toString(16).padStart(16, "0")}${"a1b2c3d4e5f60718".repeat(3)}`;

const maxMutationsFor = (scope: LinkyScope): number => {
  const def = linkyScopes[scope];
  if (def.owner !== "shard" || def.rotation === null) {
    throw new Error(`scope ${scope} does not rotate`);
  }
  return def.rotation.maxMutations;
};

const writeInRotatedShards = async <T>(
  store: LinkyStore,
  mutate: (mutations: ReadonlyArray<Mutation>) => Effect.Effect<void, Error>,
  scope: LinkyScope,
  items: ReadonlyArray<T>,
  perShard: number,
  buildMutation: (item: T, owner: Owner) => Mutation,
): Promise<void> => {
  const batchSize = Math.max(1, perShard);
  for (let offset = 0; offset < items.length; offset += batchSize) {
    if (offset > 0) await Effect.runPromise(store.rotate(scope));
    const owner = store.shardOwner(
      scope,
      await Effect.runPromise(store.activeIndex(scope)),
    );
    await Effect.runPromise(
      mutate(
        items
          .slice(offset, offset + batchSize)
          .map((item) => buildMutation(item, owner)),
      ),
    );
  }
};

const buildContacts = (count: number, pubkeys: ReadonlyArray<string> = []) =>
  Array.from({ length: count }, (_, index) => {
    const id = ContactId.orThrow(createId());
    const pubkey = pubkeys[index] ?? deterministicPubkeyHex(index);
    return {
      id,
      conversationId: directConversationIdFor(id),
      pubkey,
      npub: nip19.npubEncode(pubkey),
      name: `Heavy contact ${index + 1}`,
    };
  });

export const seedAccountHistory = async (
  store: LinkyStore,
  mutate: (mutations: ReadonlyArray<Mutation>) => Effect.Effect<void, Error>,
  history: AccountHistory,
): Promise<SeededAccountSummary> => {
  const baseSec = nowSeconds();
  const contacts = buildContacts(history.contacts, history.contactPubkeys);

  if (contacts.length > 0) {
    const targetShards = Math.max(
      1,
      Math.min(history.contactShards, contacts.length),
    );
    await writeInRotatedShards(
      store,
      mutate,
      "contacts",
      contacts,
      Math.min(
        maxMutationsFor("contacts"),
        Math.ceil(contacts.length / targetShards),
      ),
      (c, owner) => ({
        kind: "upsert",
        table: "contact",
        owner,
        row: {
          id: c.id,
          name: c.name,
          nameSetByUser: sqliteTrue,
          npub: c.npub,
        },
      }),
    );
  }

  let conversationsWritten = 0;
  if (history.messages > 0) {
    const targets = contacts.length > 0 ? contacts : buildContacts(1);
    const startSec = baseSec - history.messages * 60;
    const latestByConv = new Map<string, number>();
    const firstChatFrom = history.messages - history.chatMessages;
    const specs = Array.from({ length: history.messages }, (_, i) => {
      const contact = targets[i >= firstChatFrom ? 0 : i % targets.length]!;
      const createdAtSec = Math.max(1, startSec + i * 60);
      latestByConv.set(contact.conversationId, createdAtSec);
      return { index: i, contact, createdAtSec };
    });

    await writeInRotatedShards(
      store,
      mutate,
      "messages",
      specs,
      Math.max(1, maxMutationsFor("messages") - 10),
      ({ index, contact, createdAtSec }, owner) => ({
        kind: "upsert",
        table: "message",
        owner,
        row: {
          id: createId(),
          conversationId: contact.conversationId,
          direction: index % 2 === 0 ? "in" : "out",
          content: `Historical message #${index + 1} for heavy Evolu shard testing`,
          wrapId: randomHex(32),
          rumorId: randomHex(32),
          pubkey: contact.pubkey,
          createdAtSec,
          status: "sent",
        },
      }),
    );

    const conversations = contacts.filter((c) =>
      latestByConv.has(c.conversationId),
    );
    if (conversations.length > 0) {
      const owner = store.shardOwner(
        "messages",
        await Effect.runPromise(store.activeIndex("messages")),
      );
      await Effect.runPromise(
        mutate(
          conversations.map((c) => ({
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
      conversationsWritten = conversations.length;
    }
  }

  if (history.transactions > 0) {
    const startSec = baseSec - history.transactions * TRANSACTION_SPACING_SEC;
    const specs = Array.from({ length: history.transactions }, (_, i) => ({
      index: i,
      createdAtSec: Math.max(1, startSec + i * TRANSACTION_SPACING_SEC),
    }));
    await writeInRotatedShards(
      store,
      mutate,
      "transactions",
      specs,
      Math.max(1, maxMutationsFor("transactions") - 20),
      ({ index, createdAtSec }, owner) => {
        const method =
          TRANSACTION_METHODS[index % TRANSACTION_METHODS.length] ?? "cashu";
        const contact =
          method === "cashu_chat" && contacts.length > 0
            ? contacts[index % contacts.length]
            : undefined;
        return {
          kind: "upsert",
          table: "transaction",
          owner,
          row: {
            id: createId(),
            createdAtSec,
            direction: index % 2 === 0 ? "out" : "in",
            status: "ok",
            amount: 21 + (index % 500),
            method,
            note: `Historical payment #${index + 1}`,
            ...(contact === undefined ? {} : { contactId: contact.id }),
            mint: history.mint,
            unit: "sat",
          },
        };
      },
    );
  }

  if (history.cashuSends > 0) {
    await seedCashuHistory(store, mutate, {
      mint: history.mint,
      keysetId: history.keysetId,
      sends: history.cashuSends,
    });
  }

  const [contactsIndex, messagesIndex, transactionsIndex, cashuIndex, owners] =
    await Promise.all([
      Effect.runPromise(store.activeIndex("contacts")),
      Effect.runPromise(store.activeIndex("messages")),
      Effect.runPromise(store.activeIndex("transactions")),
      Effect.runPromise(store.activeIndex("cashu")),
      Effect.runPromise(store.syncOwners()),
    ]);

  return {
    shards: {
      contacts: contactsIndex + 1,
      messages: messagesIndex + 1,
      transactions: transactionsIndex + 1,
      cashu: cashuIndex + 1,
    },
    syncOwners: owners.length,
    rows: {
      contacts: contacts.length,
      conversations: conversationsWritten,
      messages: history.messages,
      transactions: history.transactions,
      cashuOperations: history.cashuSends,
      cashuProofs: history.cashuSends * 5,
    },
  };
};
