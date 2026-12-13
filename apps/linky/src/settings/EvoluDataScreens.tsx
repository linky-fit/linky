import { readRowOwnerId } from "@linky-fit/linky-core/lib/rowOwnerId";
import * as ST from "@linky-fit/linky-core/lib/shardTables";
import * as Evolu from "@linky-fit/linky-core/react/settings/evolu";
import { useEvoluSettings } from "@linky-fit/linky-core/react/settings/useEvoluSettings";
import { useSyncOwnerIds } from "@linky-fit/linky-core/react/useLinksync";
import type { JsonValue } from "@linky-fit/linky-core/types/json";
import { formatEvoluDebugValue } from "@linky-fit/linky-core/utils/evoluDebugValue";
import { useEffect, useMemo, useState } from "react";
import * as S from "./shared";

const {
  Button,
  Card,
  Chip,
  DataTable,
  DataValue,
  EmptyState,
  ListRow,
  LoadingState,
  Row,
  Section,
  Stack,
  Text,
} = S.UI;
const PREVIEW = 2;
const BATCH = 50;
const colsOf = (r: Record<string, JsonValue>) =>
  Object.entries(r).filter(([k]) => k !== "createdAt");

export function EvoluCurrentDataScreen() {
  const { t } = S.useTranslation();
  const evolu = Evolu.useLinkyEvolu();
  const {
    evoluShards: shards,
    requestRotateShard: rotShard,
    rotatingShardScope: rot,
  } = useEvoluSettings();
  const [data, setData] = useState<Awaited<
    ReturnType<typeof Evolu.loadEvoluCurrentData>
  > | null>(null);
  const [exp, setExp] = useState<Record<string, boolean>>({});
  useEffect(
    () => void Evolu.loadEvoluCurrentData(evolu).then(setData),
    [evolu],
  );
  const sections = useMemo(
    () =>
      Object.entries(data ?? {})
        .map(([n, rows]) => ({
          n,
          scope: ST.scopeOfTable(n),
          rows: ST.filterRowsToVisibleShards(n, rows, shards, readRowOwnerId),
        }))
        .filter(({ scope, rows }) => scope !== null || rows.length > 0),
    [data, shards],
  );
  const smBtn = (
    lbl: string,
    onPress: () => void,
    loading?: boolean,
    disabled?: boolean,
  ) => (
    <Button
      size="sm"
      variant="secondary"
      loading={loading}
      disabled={disabled}
      onPress={onPress}
    >
      {lbl}
    </Button>
  );
  const body =
    data === null ? (
      <LoadingState label={t("loading")} />
    ) : (
      <Stack gap="$lg" testID="evolu-current-data">
        <Section title={t("evoluShards")}>
          {shards.map((sh) => {
            const act = sh.rotates ? (
              smBtn(
                t("evoluShardRotate").replace("{scope}", sh.scope),
                () => void rotShard(sh.scope),
                rot === sh.scope,
                rot !== null,
              )
            ) : (
              <Text variant="label" color="$colorMuted">
                {t("evoluShardFixed")}
              </Text>
            );
            return (
              <Card key={sh.scope} gap="$xs">
                <Row justifyContent="space-between" flexWrap="wrap" gap="$sm">
                  <Text variant="label" flexShrink={1}>
                    {sh.scope}
                  </Text>
                  {act}
                </Row>
                <ListRow title={t("evoluShardIndex")} value={sh.index} />
                <ListRow
                  title={t("evoluShardVisibleCount")}
                  value={sh.visibleOwnerIds.length}
                />
                <ListRow
                  title={t("evoluShardOwner")}
                  trailing={<DataValue value={sh.ownerId} />}
                />
              </Card>
            );
          })}
        </Section>
        {sections.map(({ n, scope, rows }) => {
          const sh = shards.find((e) => e.scope === scope);
          const open = exp[n] === true;
          const shown = open ? rows : rows.slice(0, PREVIEW);
          const lbl = open
            ? t("evoluShowingAllRows")
            : t("evoluShowingPreviewRows").replace(
                "{count}",
                String(shown.length),
              );
          const bLbl = open
            ? t("evoluHideSectionDetail")
            : t("evoluShowSectionDetail").replace(
                "{count}",
                String(rows.length - shown.length),
              );
          const cols = colsOf(shown[0] ?? {}).map(([k]) => ({
            key: k,
            label: k,
          }));
          const tRows = shown.map((r, i) => ({
            key: String(i),
            cells: colsOf(r).map(([k, v]) => (
              <DataValue key={k} value={formatEvoluDebugValue(n, k, v)} />
            )),
          }));
          return (
            <Section key={n} title={n}>
              <Card gap="$xs">
                <ListRow title={t("evoluTotalRows")} value={rows.length} />
                {sh ? (
                  <ListRow
                    title={t("evoluShardIndex")}
                    value={`${sh.scope} / ${sh.index}`}
                  />
                ) : null}
                {rows.length > 0 ? (
                  <DataTable
                    accessibilityLabel={n}
                    columns={cols}
                    rows={tRows}
                  />
                ) : (
                  <EmptyState title={t("evoluNoDataYet")} />
                )}
                {rows.length > PREVIEW ? (
                  <Row flexWrap="wrap" justifyContent="space-between">
                    <Text variant="label" color="$colorMuted">
                      {lbl}
                    </Text>
                    {smBtn(bLbl, () => setExp((c) => ({ ...c, [n]: !open })))}
                  </Row>
                ) : null}
              </Card>
            </Section>
          );
        })}
      </Stack>
    );
  return <S.AppScreen route={{ kind: "evoluCurrentData" }}>{body}</S.AppScreen>;
}

export function EvoluHistoryDataScreen() {
  const { t } = S.useTranslation();
  const evolu = Evolu.useLinkyEvolu();
  const owners = useSyncOwnerIds();
  const [rows, setRows] = useState<Evolu.EvoluHistoryRow[] | null>(null);
  const [moreBusy, setMoreBusy] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [table, setTable] = useState<string | null>(null);
  useEffect(() => {
    void Evolu.loadEvoluHistoryData(evolu, BATCH, 0).then((f) => {
      setRows(f);
      setHasMore(f.length === BATCH);
    });
  }, [evolu]);
  const visible = useMemo(
    () => Evolu.historyRowsOfOwners(rows ?? [], owners),
    [rows, owners],
  );
  const tables = useMemo(
    () => [...new Set(visible.map((r) => r.table).filter(Boolean))].sort(),
    [visible],
  );
  const shown = table ? visible.filter((r) => r.table === table) : visible;
  const loadMore = () => {
    if (moreBusy || !hasMore || rows === null) return;
    setMoreBusy(true);
    void Evolu.loadEvoluHistoryData(evolu, BATCH, rows.length)
      .then((m) => {
        setRows([...rows, ...m]);
        setHasMore(m.length === BATCH);
      })
      .finally(() => setMoreBusy(false));
  };
  const cols = [
    { key: "table", label: t("evoluTable") },
    { key: "column", label: t("evoluColumn") },
    { key: "id", label: t("evoluId") },
    { key: "value", label: t("evoluValue"), span: 2 },
    { key: "timestamp", label: t("evoluTimestamp") },
  ];
  const tRows = shown.map((r, i) => ({
    key: String(i),
    cells: [
      r.table,
      r.column,
      <DataValue key="id" value={r.id} previewLength={r.id.length} />,
      <DataValue
        key="value"
        value={formatEvoluDebugValue(r.table, r.column, r.value)}
      />,
      r.timestamp,
    ],
  }));
  const moreBtn = (
    <Button
      alignSelf="center"
      variant="secondary"
      loading={moreBusy}
      onPress={loadMore}
    >
      {t("loadMore")}
    </Button>
  );
  const foot = hasMore ? (
    moreBtn
  ) : rows && rows.length > 0 ? (
    <Text textAlign="center" color="$colorMuted">
      {t("allRecordsLoaded")}
    </Text>
  ) : null;
  const body =
    rows === null ? (
      <LoadingState label={t("loading")} />
    ) : (
      <Stack gap="$lg" testID="evolu-history-data">
        {tables.length > 0 ? (
          <Row flexWrap="wrap" gap="$sm" aria-label={t("filterByTable")}>
            <Chip
              label={t("all")}
              selected={table === null}
              onPress={() => setTable(null)}
            />
            {tables.map((n) => (
              <Chip
                key={n}
                label={n}
                selected={table === n}
                onPress={() => setTable(n)}
              />
            ))}
          </Row>
        ) : null}
        {shown.length > 0 ? (
          <DataTable
            accessibilityLabel={t("evoluHistory")}
            columns={cols}
            rows={tRows}
          />
        ) : (
          <EmptyState title={t("evoluNoDataYet")} />
        )}
        {foot}
      </Stack>
    );
  return <S.AppScreen route={{ kind: "evoluHistoryData" }}>{body}</S.AppScreen>;
}
