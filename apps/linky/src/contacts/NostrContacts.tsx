import { encodeNpub, parsePubkey, type NostrContact } from "@linky-fit/linkstr";
import { useAtomValue, useLinkstrCommands } from "@linky-fit/linkstr-react";
import { loadCachedProfile } from "@linky-fit/linky-core/lib/profileCache";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { blockListAtom } from "@linky-fit/linky-core/state/contacts/blockList";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { normalizeNpubIdentifier } from "@linky-fit/linky-core/utils/nostrNpub";
import { isDeletedContact } from "@linky-fit/linky-core/utils/contactName";
import {
  formatShortNpub,
  getBestNostrName,
} from "@linky-fit/linky-core/utils/formatting";
import type { ContactRowLike } from "@linky-fit/linky-core/types/appTypes";
import { Button, ListRow, Stack, Text } from "@linky-fit/ui";
import { Exit } from "effect";
import { useState } from "react";

const PAGE = 10;

export function NostrContacts({
  contacts,
  onPick,
}: {
  readonly contacts: readonly ContactRowLike[];
  readonly onPick: (npub: string) => void;
}) {
  const { t } = useTranslation();
  const { kv } = useAtomValue(platformAtom);
  const blocked = useAtomValue(blockListAtom);
  const { fetchNostrContacts } = useLinkstrCommands();
  const [results, setResults] = useState<
    readonly NostrContact[] | "loading" | "failed" | null
  >(null);
  const [limit, setLimit] = useState(PAGE);
  const load = async () => {
    setResults("loading");
    const result = await fetchNostrContacts();
    setResults(Exit.isSuccess(result) ? result.value : "failed");
  };
  if (!results || typeof results === "string")
    return (
      <Stack gap="$xs">
        <Button
          variant="secondary"
          icon="Nostr"
          testID="nostr-contacts"
          loading={results === "loading"}
          onPress={() => void load()}
        >
          {t("chooseNostrContacts")}
        </Button>
        {results === "failed" ? (
          <Text color="$colorMuted">{t("nostrContactsFailed")}</Text>
        ) : null}
      </Stack>
    );
  const known = new Set(blocked);
  for (const row of contacts) {
    const p =
      row.npub &&
      !isDeletedContact(row) &&
      parsePubkey(normalizeNpubIdentifier(row.npub) ?? row.npub);
    if (p) known.add(p);
  }
  const people = results.filter(({ pubkey }) => !known.has(pubkey));
  return (
    <Stack gap="$xs">
      <Text fontWeight="$semibold">{t("chooseNostrContacts")}</Text>
      {people.length === 0 ? (
        <Text color="$colorMuted">{t("nostrContactsEmpty")}</Text>
      ) : null}
      {people.slice(0, limit).map(({ pubkey, petname, list }) => {
        const npub = encodeNpub(pubkey);
        const profile = loadCachedProfile(kv, npub)?.metadata;
        const name = petname || (profile && getBestNostrName(profile));
        const short = formatShortNpub(npub);
        return (
          <ListRow
            key={pubkey}
            title={name || short}
            description={[list, name && short].filter(Boolean).join(" · ")}
            onPress={() => onPick(npub)}
          />
        );
      })}
      {people.length > limit ? (
        <Button variant="secondary" onPress={() => setLimit(limit + PAGE)}>
          {t("loadMore")}
        </Button>
      ) : null}
    </Stack>
  );
}
