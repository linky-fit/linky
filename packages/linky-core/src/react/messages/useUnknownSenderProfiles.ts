import type { ProfileMetadata } from "@linky-fit/linkstr";
import type { KeyValueStorage } from "@linky-fit/linksync/evolu";
import { useAtom, useLinkstrCommands } from "@linky-fit/linkstr-react";
import React from "react";
import {
  getProfilePictureUrl,
  loadCachedProfile,
} from "../../lib/profileCache";
import { unknownNamesAtom } from "../../state/contacts/chatContacts";
import type { LocalNostrMessage } from "../../types/appTypes";
import { getBestNostrName } from "../../utils/formatting";
import { normalizeNpubIdentifier } from "../../utils/nostrNpub";
import { fetchAndCacheProfiles } from "../useLinkstrProfileSync";

const INLINE_NPUB_PATTERN =
  /(?:nostr:)?npub1[023456789acdefghjklmnpqrstuvwxyz]+(?:@npub\.cash)?/gi;

const extractMentionedNpubs = (content: string): string[] => {
  const matches = content.match(INLINE_NPUB_PATTERN);
  if (!matches) return [];

  const seen = new Set<string>();
  const npubs: string[] = [];

  for (const match of matches) {
    const npub = normalizeNpubIdentifier(match);
    if (!npub || seen.has(npub)) continue;
    seen.add(npub);
    npubs.push(npub);
  }

  return npubs;
};

interface UseUnknownSenderProfilesParams {
  /** The open conversation, whose mentioned npubs need names too. */
  chatMessages: readonly LocalNostrMessage[];
  /** Fetching waits for the Nostr runtime; cached profiles apply at once. */
  enabled: boolean;
  kv: KeyValueStorage;
  setNostrPictureByNpub: React.Dispatch<
    React.SetStateAction<Readonly<Record<string, string | null>>>
  >;
  unknownContacts: ReadonlyArray<{ readonly npub?: string | null }>;
}

/**
 * Names and pictures of unknown senders and of npubs the open conversation
 * mentions. They are not watched; a cached read or one batched profile fetch
 * feeds both.
 */
export const useUnknownSenderProfiles = ({
  chatMessages,
  enabled,
  kv,
  setNostrPictureByNpub,
  unknownContacts,
}: UseUnknownSenderProfilesParams) => {
  const [unknownNames, setUnknownNames] = useAtom(unknownNamesAtom);
  const nostrMetadataInFlight = React.useRef<Set<string>>(new Set());

  const unknownContactNpubs = React.useMemo(() => {
    const seen = new Set<string>();
    const npubs: string[] = [];

    for (const contact of unknownContacts) {
      const npub = normalizeNpubIdentifier(contact.npub ?? "");
      if (!npub) continue;
      if (seen.has(npub)) continue;
      seen.add(npub);
      npubs.push(npub);
    }

    return npubs;
  }, [unknownContacts]);

  const chatMentionedNpubs = React.useMemo(() => {
    const seen = new Set<string>();
    const npubs: string[] = [];

    for (const message of chatMessages) {
      for (const npub of extractMentionedNpubs(message.content)) {
        if (seen.has(npub)) continue;
        seen.add(npub);
        npubs.push(npub);
      }
    }

    return npubs;
  }, [chatMessages]);

  const prefetchedMessageNpubs = React.useMemo(() => {
    const seen = new Set<string>();
    const npubs: string[] = [];

    for (const npub of unknownContactNpubs) {
      if (seen.has(npub)) continue;
      seen.add(npub);
      npubs.push(npub);
    }

    for (const npub of chatMentionedNpubs) {
      if (seen.has(npub)) continue;
      seen.add(npub);
      npubs.push(npub);
    }

    return npubs;
  }, [chatMentionedNpubs, unknownContactNpubs]);

  const { fetchProfiles: fetchProfilesOneShot } = useLinkstrCommands();

  const unknownNamesRef = React.useRef(unknownNames);
  unknownNamesRef.current = unknownNames;

  React.useEffect(() => {
    let cancelled = false;

    const applyMetadata = (npub: string, metadata: ProfileMetadata | null) => {
      if (cancelled) return;
      const name = metadata ? getBestNostrName(metadata) : null;
      setUnknownNames((prev) =>
        prev[npub] !== undefined ? prev : { ...prev, [npub]: name },
      );
      const url = getProfilePictureUrl(metadata);
      if (url) {
        setNostrPictureByNpub((prev) =>
          npub in prev ? prev : { ...prev, [npub]: url },
        );
      }
    };

    const run = async () => {
      const uncached: string[] = [];
      const known = unknownNamesRef.current;
      for (const npub of prefetchedMessageNpubs) {
        if (known[npub] !== undefined) continue;

        const cached = loadCachedProfile(kv, npub);
        if (cached) {
          applyMetadata(npub, cached.metadata);
          continue;
        }

        if (!enabled) continue;
        if (nostrMetadataInFlight.current.has(npub)) continue;
        uncached.push(npub);
      }
      if (uncached.length === 0) return;

      for (const npub of uncached) nostrMetadataInFlight.current.add(npub);
      try {
        const fetched = await fetchAndCacheProfiles(
          kv,
          fetchProfilesOneShot,
          uncached,
        );
        for (const [npub, metadata] of fetched) applyMetadata(npub, metadata);
      } finally {
        for (const npub of uncached) nostrMetadataInFlight.current.delete(npub);
      }
    };

    void run();

    return () => {
      cancelled = true;
    };
  }, [
    enabled,
    fetchProfilesOneShot,
    kv,
    prefetchedMessageNpubs,
    setNostrPictureByNpub,
    setUnknownNames,
  ]);
};
