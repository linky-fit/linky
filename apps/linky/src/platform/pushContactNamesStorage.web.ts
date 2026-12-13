import { decodeNpub } from "@linky-fit/linkstr";
import { Schema } from "effect";
import {
  createContactNameFormatter,
  getContactName,
} from "@linky-fit/linky-core/utils/contactName";
import { normalizeNpubIdentifier } from "@linky-fit/linky-core/utils/nostrNpub";
import { asNonEmptyString } from "@linky-fit/linky-core/utils/validation";
import { canUseIndexedDb, inIdbStore } from "./browserStorage.web";

const DB = "linky-push-contact-names-v1";
const STORE = "contacts";
const Stored = Schema.Struct({
  name: Schema.String,
  nameSetByUser: Schema.optional(Schema.Boolean),
  npub: Schema.String,
  pubkey: Schema.String,
  updatedAt: Schema.Number,
});
const isStored = Schema.is(Stored);

export const storePushContactNamesOf = async (
  contacts: ReadonlyArray<{
    readonly name?: string | null | undefined;
    readonly npub?: string | null | undefined;
    readonly nameSetByUser?: boolean | null | undefined;
  }>,
): Promise<void> => {
  if (!canUseIndexedDb()) return;
  const seen = new Set<string>();
  const updatedAt = Date.now();
  const records: Array<typeof Stored.Type> = [];
  for (const c of contacts) {
    const npub = normalizeNpubIdentifier(c.npub ?? "");
    const name = getContactName({
      name: (c.name ?? "").trim(),
      npub: npub ?? "",
    });
    const pubkey = npub ? decodeNpub(npub) : null;
    if (!pubkey || !npub || !name || seen.has(pubkey)) continue;
    seen.add(pubkey);
    records.push({
      name,
      npub,
      pubkey,
      updatedAt,
      nameSetByUser: c.nameSetByUser === true,
    });
  }
  await inIdbStore(
    DB,
    STORE,
    "readwrite",
    (s) => {
      s.clear();
      for (const r of records) s.put(r);
      return () => undefined;
    },
    { keyPath: "pubkey" },
  );
};

export const getStoredPushContactName = async (
  pubkey: string,
): Promise<string | null> => {
  const norm = asNonEmptyString(pubkey);
  if (!norm || !canUseIndexedDb()) return null;
  const val: unknown = await inIdbStore(
    DB,
    STORE,
    "readonly",
    (s) => {
      const req = s.getAll();
      return () => req.result;
    },
    { keyPath: "pubkey" },
  );
  const records = Schema.is(Schema.Array(Schema.Unknown))(val)
    ? val.filter(isStored)
    : [];
  const contact = records.find((r) => r.pubkey === norm);
  return contact ? createContactNameFormatter(records)(contact) || null : null;
};
