import { PrivateDirectMessage } from "nostr-tools/kinds";
import { decode } from "nostr-tools/nip19";
import { createRumor, createSeal, createWrap } from "nostr-tools/nip59";
import {
  SimplePool,
  useWebSocketImplementation as setWs,
} from "nostr-tools/pool";
import { generateSecretKey } from "nostr-tools/pure";
import type { Event } from "nostr-tools/pure";
import WebSocket from "ws";
import {
  contactMessageSubject,
  formatContactMessage,
  parseContactMessage,
} from "../src/contactMessage.js";

// Node's WebSocket re-emits errors on close and loops in nostr-tools; `ws` does not.
setWs(WebSocket);

const DEFAULT_NPUBS = [
  "npub1wfxgaznkc7xz9t7zk6mwrn665twz6ghqdgmx0l3lumus2hhjs0yquvld92",
];
const DEFAULT_RELAYS = [
  "wss://relay.damus.io",
  "wss://nos.lol",
  "wss://relay.0xchat.com",
  "wss://nostr.linky.fit",
];
const HEADERS = {
  "access-control-allow-origin": "*",
  "cache-control": "no-store",
  "content-type": "application/json; charset=utf-8",
} as const;

const list = (v: string | undefined, fb: readonly string[]) => {
  const items = (v ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return items.length ? items : fb;
};

export const npubToHex = (npub: string): string | null => {
  try {
    const d = decode(npub);
    return d.type === "npub" ? d.data : null;
  } catch {
    return null;
  }
};

export type PublishResults = readonly PromiseSettledResult<string>[];
export type Publish = (
  relays: readonly string[],
  event: Event,
) => Promise<PublishResults>;

const publishToRelays: Publish = async (relays, event) => {
  const pool = new SimplePool();
  try {
    return await Promise.allSettled(
      pool.publish([...relays], event, { maxWait: 6_000 }),
    );
  } finally {
    pool.destroy();
  }
};

const err = (reason: string, status: number) =>
  Response.json({ status: "ERROR", reason }, { status, headers: HEADERS });

export const handleContactRequest = async (
  request: Request,
  opts: {
    readonly recipients?: readonly string[];
    readonly relays?: readonly string[];
    readonly publish?: Publish;
    readonly now?: () => number;
  } = {},
): Promise<Response> => {
  if (request.method === "OPTIONS") {
    return new Response(null, {
      headers: {
        ...HEADERS,
        "access-control-allow-methods": "POST, OPTIONS",
        "access-control-allow-headers": "content-type",
      },
    });
  }
  if (request.method !== "POST") return err("Method not allowed.", 405);
  const contact = parseContactMessage(await request.json().catch(() => null));
  if (!contact) return err("Expected a contact message.", 400);
  if (contact.website !== undefined)
    return Response.json({ status: "OK" }, { headers: HEADERS });

  const recipients =
    opts.recipients ?? list(process.env.FAZOLE_CONTACT_NPUBS, DEFAULT_NPUBS);
  const relays =
    opts.relays ?? list(process.env.FAZOLE_CONTACT_RELAYS, DEFAULT_RELAYS);
  const publish = opts.publish ?? publishToRelays;
  const pubkeys = recipients
    .map(npubToHex)
    .filter((k): k is string => k !== null);
  if (pubkeys.length !== recipients.length)
    return err("The contact recipients are misconfigured.", 500);

  const key = generateSecretKey();
  const rumor = createRumor(
    {
      kind: PrivateDirectMessage,
      created_at: Math.floor((opts.now ?? Date.now)() / 1000),
      content: formatContactMessage(contact),
      tags: [
        ...pubkeys.map((k) => ["p", k]),
        ["subject", contactMessageSubject(contact)],
      ],
    },
    key,
  );
  const res = (
    await Promise.all(
      pubkeys.map((k) =>
        publish(relays, createWrap(createSeal(rumor, key, k), k)),
      ),
    )
  ).flat();
  return res.some((r) => r.status === "fulfilled")
    ? Response.json({ status: "OK" }, { headers: HEADERS })
    : err("No relay accepted the message.", 502);
};

const handle = (r: Request) => handleContactRequest(r);
export const POST = handle;
export const OPTIONS = handle;
export default { fetch: handle };
