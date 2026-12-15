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
  ListRow,
  Row,
  Section,
  Stack,
  Text,
} from "@linky-fit/ui";
import { useState } from "react";

function Stars({ rating }: { readonly rating: MintRating }) {
  const { lang, t } = useTranslation();
  const average = rating.average.toLocaleString(normalizeLocale(lang), {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  return (
    <Text variant="caption" color="$colorMuted" testID="mint-stars">
      ★ {average} / 5 ·{" "}
      {t("mintRatingCount").replace("{count}", String(rating.count))}
    </Text>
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
  if (!row && !detail) return null;
  const names = (detail ? contacts : contacts.slice(0, 2))
    .map((c) => c.name)
    .join(", ");
  return (
    <Stack gap="$xs">
      {contacts.length ? (
        <Row gap="$sm" alignItems="center" testID="mint-contacts">
          <AvatarGroup
            people={contacts.map(({ name, pictureUrl }) => ({
              name,
              uri: pictureUrl ?? undefined,
            }))}
            max={3}
            size="sm"
          />
          <Text variant="label" flexShrink={1}>
            {t("mintContactTrust").replace("{count}", String(contacts.length))}{" "}
            · {names}
            {!detail && contacts.length > 2 ? " +" + (contacts.length - 2) : ""}
          </Text>
        </Row>
      ) : detail ? (
        <Text variant="caption" color="$colorMuted">
          {t("mintNoContactTrust")}
        </Text>
      ) : null}
      {row?.rating ? <Stars rating={row.rating} /> : null}
    </Stack>
  );
}

export function MintRatings({
  mint,
  compact,
}: {
  readonly mint: string;
  readonly compact?: boolean;
}) {
  const { lang, t } = useTranslation();
  const { ranked, loading, offline, retry } = useMintDiscovery();
  const row = ranked.find((r) => r.mint === mint);
  const rating = row?.rating;
  return (
    <Stack gap="$xs">
      <MintSignals row={row} detail />
      {rating ? (
        <>
          {!compact && (
            <>
              <Text variant="caption" color="$colorMuted">
                {t("mintRatingsStats")
                  .replace("{five}", String(rating.fiveStars))
                  .replace("{low}", String(rating.low))}
              </Text>
              <Text variant="caption" color="$colorMuted">
                {t("mintLatestRating").replace(
                  "{when}",
                  formatTimeAgo(rating.latest, lang),
                )}
              </Text>
            </>
          )}
          <Text variant="caption" color="$colorMuted">
            {t("mintRatingsWarning")}
          </Text>
        </>
      ) : offline ? (
        <ListRow
          title={t("mintRatingsOffline")}
          value={t("mintRatingsRetry")}
          onPress={retry}
        />
      ) : (
        <Text variant="caption" color="$colorMuted">
          {t(loading ? "mintRatingsLoading" : "mintUnrated")}
        </Text>
      )}
    </Stack>
  );
}

export function MintDiscovery({
  query,
  preview,
  exclude,
  onChoose,
  limit: initialLimit = 10,
  contactsOnly = false,
}: {
  readonly query: string;
  readonly preview: string | null;
  readonly exclude: readonly string[];
  readonly onChoose: (mint: string) => void;
  readonly limit?: number;
  readonly contactsOnly?: boolean;
}) {
  const { t } = useTranslation();
  const { ranked, loading, offline, retry } = useMintDiscovery();
  const [limit, setLimit] = useState(initialLimit);
  const info = useMintInfoByUrl();
  const filter = query.trim().toLowerCase();
  const matches = ranked.filter(
    (r) =>
      (!contactsOnly || r.contacts.length) &&
      !exclude.includes(r.mint) &&
      (r.mint.toLowerCase().includes(filter) ||
        getMintInfoName(info.get(r.mint)?.infoJson)
          ?.toLowerCase()
          .includes(filter)),
  );
  if (
    (preview && (!matches.length || matches.some((r) => r.mint === preview))) ||
    (contactsOnly && !matches.length)
  )
    return null;
  const visible = matches.slice(0, limit);
  const renderRow = (row: MintSignal) => (
    <ListRow
      key={row.mint}
      testID="mint-discovery-row"
      title={<MintIdentity mint={row.mint} />}
      chevron
      description={<MintSignals row={row} />}
      onPress={() => onChoose(row.mint)}
    />
  );
  return (
    <Stack gap="$md">
      {visible.some((r) => r.contacts.length) && (
        <Section title={t("mintByContacts")}>
          {visible.filter((r) => r.contacts.length).map(renderRow)}
        </Section>
      )}
      {!contactsOnly && visible.some((r) => !r.contacts.length) && (
        <Section title={t("mintExplore")}>
          {visible.filter((r) => !r.contacts.length).map(renderRow)}
          <Text variant="caption" color="$colorMuted">
            {t("mintRatingsWarning")}
          </Text>
        </Section>
      )}
      {matches.length > limit && (
        <Button variant="ghost" onPress={() => setLimit(limit + 10)}>
          {t("loadMore")}
        </Button>
      )}
      {!contactsOnly &&
        (offline ? (
          <ListRow
            title={t("mintRatingsOffline")}
            value={t("mintRatingsRetry")}
            onPress={retry}
          />
        ) : loading || !matches.length ? (
          <Text color="$colorMuted" variant="caption">
            {t(loading ? "mintRatingsLoading" : "mintNoMatches")}
          </Text>
        ) : null)}
    </Stack>
  );
}
