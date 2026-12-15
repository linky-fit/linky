import { useMintSections } from "./useKnownMints";
import { MintIdentity } from "./MintParts";
import { getMintInfoName } from "@linky-fit/linky-core/lib/mintInfoHelpers";
import { useMintInfoByUrl } from "@linky-fit/linky-core/react/wallet/useMintInfo";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useMintDiscovery } from "@linky-fit/linky-core/react/wallet/useMintDiscovery";
import type {
  MintSignal,
  MintRating,
} from "@linky-fit/linky-core/state/wallet/mintRatings";
import {
  formatTimeAgo,
  normalizeLocale,
} from "@linky-fit/linky-core/utils/formatting";
import {
  AvatarGroup,
  Button,
  Icon,
  Pressable,
  ListRow,
  Row,
  Section,
  Stack,
  Text,
} from "@linky-fit/ui";
import { useState } from "react";

function Stars({ rating }: { readonly rating: MintRating }) {
  const { lang, t } = useTranslation();
  const [open, setOpen] = useState(false);
  const average = rating.average.toLocaleString(normalizeLocale(lang), {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  return (
    <Stack gap="$xs">
      <Pressable
        testID="mint-stars"
        aria-expanded={open}
        gap="$xs"
        minHeight="$controlSm"
        alignSelf="flex-start"
        onPress={() => setOpen(!open)}
      >
        <Text variant="label" color="$colorSubtle">
          ★ {average}
        </Text>
        <Text variant="caption" color="$colorMuted">
          · Nostr ({rating.count})
        </Text>
        <Icon name="Info" size="sm" color="$colorMuted" />
      </Pressable>
      {open && (
        <Stack gap="$xs">
          <Text variant="caption" color="$colorMuted">
            {t("mintRatingCount").replace("{count}", String(rating.count))} ·{" "}
            {t("mintLatestRating").replace(
              "{when}",
              formatTimeAgo(rating.latest, lang),
            )}
          </Text>
          <Text variant="caption" color="$colorMuted">
            {t("mintRatingsStats")
              .replace("{five}", String(rating.fiveStars))
              .replace("{low}", String(rating.low))}
          </Text>
          <Text variant="caption" color="$colorMuted">
            {t("mintRatingsWarning")}
          </Text>
        </Stack>
      )}
    </Stack>
  );
}

export function MintSignals({
  row,
  detail = false,
}: {
  readonly row?: MintSignal | undefined;
  readonly detail?: boolean;
}) {
  const { t } = useTranslation();
  const contacts = row?.contacts ?? [];
  if (!contacts.length) return null;
  const names = (detail ? contacts : contacts.slice(0, 2))
    .map((c) => c.name)
    .join(", ");
  return (
    <Row gap="$sm" flexShrink={1} testID="mint-contacts">
      <AvatarGroup
        people={contacts.map(({ name, pictureUrl }) => ({
          name,
          uri: pictureUrl ?? undefined,
        }))}
        max={3}
        size="xs"
      />
      <Text
        variant="caption"
        color="$colorMuted"
        flexShrink={1}
        $platform-web={{ wordBreak: "break-word" }}
      >
        {t("mintContactTrust").replace("{count}", String(contacts.length))} ·{" "}
        {names}
        {!detail && contacts.length > 2 ? " +" + (contacts.length - 2) : ""}
      </Text>
    </Row>
  );
}

export function MintRatings({ mint }: { readonly mint: string }) {
  const { t } = useTranslation();
  const { ranked, loading, offline, retry } = useMintDiscovery();
  const row = ranked.find((r) => r.mint === mint);
  return (
    <Row flexWrap="wrap" gap="$sm" justifyContent="space-between">
      <MintSignals row={row} detail />
      {row?.rating ? (
        <Stars rating={row.rating} />
      ) : offline ? (
        <Pressable onPress={retry} minHeight="$controlSm">
          <Text variant="caption" color="$colorMuted">
            {t("mintRatingsOffline")} · {t("mintRatingsRetry")}
          </Text>
        </Pressable>
      ) : (
        <Text variant="caption" color="$colorMuted">
          {t(loading ? "mintRatingsLoading" : "mintUnrated")}
        </Text>
      )}
    </Row>
  );
}

export function MintDiscovery({
  query,
  preview,
  exclude,
  onChoose,
  limit: initialLimit = 10,
}: {
  readonly query: string;
  readonly preview: string | null;
  readonly exclude: readonly string[];
  readonly onChoose: (mint: string) => void;
  readonly limit?: number;
}) {
  const { t } = useTranslation();
  const { ranked, loading, offline, retry } = useMintDiscovery();
  const [limit, setLimit] = useState(initialLimit);
  const info = useMintInfoByUrl();
  const { suggestions } = useMintSections();
  const filter = query.trim().toLowerCase();
  const matchesQuery = (mint: string) =>
    !exclude.includes(mint) &&
    (mint.toLowerCase().includes(filter) ||
      getMintInfoName(info.get(mint)?.infoJson)
        ?.toLowerCase()
        .includes(filter));
  const presets = suggestions.filter(matchesQuery);
  const matches = ranked.filter(
    (row) => !presets.includes(row.mint) && matchesQuery(row.mint),
  );
  const empty = !presets.length && !matches.length;
  if (
    preview &&
    (empty ||
      presets.includes(preview) ||
      matches.some((row) => row.mint === preview))
  )
    return null;
  const visible = matches.slice(0, limit);
  const renderRow = (row: MintSignal) => (
    <ListRow
      key={row.mint}
      testID="mint-discovery-row"
      title={<MintIdentity mint={row.mint} listed />}
      chevron
      description={<MintSignals row={row} />}
      onPress={() => onChoose(row.mint)}
    />
  );
  return (
    <Stack gap="$md">
      {presets.length > 0 && (
        <Section title={t("mintSuggestions")}>
          {presets.map((mint) =>
            renderRow(
              ranked.find((row) => row.mint === mint) ?? { mint, contacts: [] },
            ),
          )}
        </Section>
      )}
      {visible.some((r) => r.contacts.length) && (
        <Section title={t("mintByContacts")}>
          {visible.filter((r) => r.contacts.length).map(renderRow)}
        </Section>
      )}
      {visible.some((r) => !r.contacts.length) && (
        <Section title={t("mintExplore")}>
          {visible.filter((r) => !r.contacts.length).map(renderRow)}
        </Section>
      )}
      {matches.length > limit && (
        <Button variant="ghost" onPress={() => setLimit(limit + 10)}>
          {t("loadMore")}
        </Button>
      )}
      {offline ? (
        <ListRow
          title={t("mintListOffline")}
          value={t("mintRatingsRetry")}
          onPress={retry}
        />
      ) : loading || empty ? (
        <Text color="$colorMuted" variant="caption">
          {t(loading ? "loading" : "mintNoMatches")}
        </Text>
      ) : null}
    </Stack>
  );
}
