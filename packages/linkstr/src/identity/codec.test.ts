import { getPublicKey, nip19 } from "nostr-tools";
import { NostrSecretKey, Pubkey } from "../domain/primitives";
import { decodeNprofile, decodeNprofilePubkey, parsePubkey } from "./codec";

const secretKey = NostrSecretKey.make(new Uint8Array(32).fill(1));
const pubkey = Pubkey.make(getPublicKey(secretKey));

describe("identity codec", () => {
  it("reads an nprofile's key and its usable relay hints", () => {
    const nprofile = nip19.nprofileEncode({
      pubkey,
      relays: [
        "wss://relay.example",
        "https://not-a-relay",
        "wss://relay.example",
      ],
    });

    expect(decodeNprofile(` ${nprofile} `)).toEqual({
      pubkey,
      relays: ["wss://relay.example"],
    });
    expect(decodeNprofilePubkey(nprofile)).toBe(pubkey);
    expect(decodeNprofile(nip19.npubEncode(pubkey))).toBeNull();
  });

  it("parses npub and case-insensitive raw hex", () => {
    expect(parsePubkey(nip19.npubEncode(pubkey))).toBe(pubkey);
    expect(parsePubkey(pubkey.toUpperCase())).toBe(pubkey);
  });
});
