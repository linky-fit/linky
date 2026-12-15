import {
  AsyncResult,
  useAtomRefresh,
  useAtomValue,
} from "@linky-fit/linkstr-react";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  mintRatingsAtom,
  type MintRating,
} from "@linky-fit/linky-core/state/wallet/mintRatings";
import {
  formatTimeAgo,
  normalizeLocale,
} from "@linky-fit/linky-core/utils/formatting";
import { Button, ListRow, Row, Section, Stack, Text } from "@linky-fit/ui";
import { useState } from "react";

function Stars({ rating }: { readonly rating: MintRating }) {
  const { lang, t } = useTranslation();
  const average = rating.average.toLocaleString(normalizeLocale(lang), {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  return (
    <Row gap="$sm" flexWrap="wrap" testID="mint-stars">
      <Text variant="label" color="$warningText">
        ★ {average} / 5
      </Text>
      <Text variant="caption" color="$colorMuted">
        {t("mintRatingCount").replace("{count}", String(rating.count))}
      </Text>
    </Row>
  );
}

type Props =
  | { readonly mint: string; readonly compact?: boolean }
  | {
      readonly query: string;
      readonly preview: string | null;
      readonly onChoose: (mint: string) => void;
    };

export function MintRatings(props: Props) {
  const { lang, t } = useTranslation();
  const ratings = useAtomValue(mintRatingsAtom);
  const retry = useAtomRefresh(mintRatingsAtom);
  const [limit, setLimit] = useState(10);
  if ("query" in props && props.preview && !AsyncResult.isSuccess(ratings))
    return null;
  if (AsyncResult.isInitial(ratings))
    return (
      <Text variant="caption" color="$colorMuted">
        {t("mintRatingsLoading")}
      </Text>
    );
  if (AsyncResult.isFailure(ratings))
    return (
      <ListRow
        title={t("mintRatingsOffline")}
        value={t("mintRatingsRetry")}
        onPress={retry}
      />
    );
  const warning = (
    <Text variant="caption" color="$colorMuted">
      {t("mintRatingsWarning")}
    </Text>
  );
  if ("mint" in props) {
    const rating = ratings.value.find((row) => row.mint === props.mint);
    if (!rating)
      return (
        <Text variant="caption" color="$colorMuted">
          {t("mintUnrated")}
        </Text>
      );
    return (
      <Stack gap="$xs">
        <Stars rating={rating} />
        {!props.compact && (
          <Stack gap="$xs">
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
          </Stack>
        )}
        {warning}
      </Stack>
    );
  }
  const query = props.query.trim().toLowerCase();
  const matches = ratings.value.filter((r) =>
    r.mint.toLowerCase().includes(query),
  );
  if (
    props.preview &&
    (!matches.length || matches.some((r) => r.mint === props.preview))
  )
    return null;
  return (
    <Section title={t("mintExplore")}>
      {matches.length ? (
        warning
      ) : (
        <Text color="$colorMuted">{t("mintNoMatches")}</Text>
      )}
      {matches.slice(0, limit).map((rating) => (
        <ListRow
          key={rating.mint}
          testID="mint-discovery-row"
          title={rating.mint.replace(/^https:\/\//, "")}
          wrapTitle
          icon="Bean"
          description={<Stars rating={rating} />}
          onPress={() => props.onChoose(rating.mint)}
        />
      ))}
      {matches.length > limit && (
        <Button variant="ghost" onPress={() => setLimit(limit + 10)}>
          {t("loadMore")}
        </Button>
      )}
    </Section>
  );
}
