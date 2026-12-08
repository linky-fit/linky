import {
  CashuTokenText,
  Chat,
  DEFAULT_NOSTR_RELAYS,
  decodeNpub,
  NostrSecretKey,
  RelayUrl,
  runLinkstr,
  TokenMessageDraft,
} from "@linky-fit/linkstr";
import { Effect } from "effect";

/** Collects the change left over after a redeemed token paid its Lightning address. */
export const CHANGE_COLLECTOR_NPUB =
  "npub1xuxvcnmw4drf8duzalvalxrfxjvwtrjdmwxy0ez2e62uje4drrvqu6pz2w";

const relays = () =>
  (import.meta.env.VITE_NOSTR_RELAYS || DEFAULT_NOSTR_RELAYS.join(","))
    .split(",")
    .map((url: string) => RelayUrl.make(url.trim()));

/** Sends the token in a chat message from a throwaway key. */
export const forwardCashuTokenPrivately = async (args: {
  recipientNpub: string;
  token: string;
}): Promise<void> => {
  const to = decodeNpub(args.recipientNpub);
  if (!to) throw new Error("Invalid npub");
  await runLinkstr(
    {
      secretKey: NostrSecretKey.make(
        crypto.getRandomValues(new Uint8Array(32)),
      ),
      readRelays: relays(),
      writeRelays: relays(),
      allowInsecureLocalhost:
        import.meta.env.VITE_ALLOW_INSECURE_LOCALHOST_RELAYS === "1",
    },
    Effect.flatMap(Chat, (chat) =>
      chat.sendToken(
        new TokenMessageDraft({ to, token: CashuTokenText.make(args.token) }),
      ),
    ),
  );
};
