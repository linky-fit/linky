import { Effect } from "effect";
import { nowSeconds } from "./time";
import { getEventHash, verifyEvent, type EventTemplate } from "nostr-tools";
import type { ExternalSigner } from "../services/LinkstrIdentity";

export const signExternal = async (
  signer: ExternalSigner,
  template: EventTemplate,
) => {
  const { kind, created_at, content, tags } = template;
  const event = { kind, created_at, content, tags, pubkey: signer.pubkey };
  const id = getEventHash(event);
  const sig = await signer.signEvent(JSON.stringify({ ...event, id, sig: "" }));
  const signed = { ...event, id, sig };
  if (!verifyEvent(signed)) throw new Error("Invalid external signature");
  return signed;
};

/** Proves control and checks the messaging permissions without publishing anything. */
export const checkExternalSigner = async (signer: ExternalSigner) => {
  const challenge = crypto.randomUUID();
  const content = await signer.encrypt(signer.pubkey, challenge);
  if ((await signer.decrypt(signer.pubkey, content)) !== challenge)
    throw new Error("External signer failed round trip");
  await signExternal(signer, {
    kind: 13,
    content,
    tags: [],
    created_at: Effect.runSync(nowSeconds),
  });
};
