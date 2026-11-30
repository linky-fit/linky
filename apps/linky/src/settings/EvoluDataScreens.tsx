import { readRowOwnerId } from "@linky-fit/linky-core/lib/rowOwnerId";
import {
  filterRowsToVisibleShards,
  scopeOfTable,
} from "@linky-fit/linky-core/lib/shardTables";
import {
  loadEvoluCurrentData,
  historyRowsOfOwners,
  loadEvoluHistoryData,
  useLinkyEvolu,
  type EvoluHistoryRow,
} from "@linky-fit/linky-core/react/settings/evolu";
import { useEvoluSettings } from "@linky-fit/linky-core/react/settings/useEvoluSettings";
import { useSyncOwnerIds } from "@linky-fit/linky-core/react/useLinksync";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import type { JsonValue } from "@linky-fit/linky-core/types/json";
import { formatEvoluDebugValue } from "@linky-fit/linky-core/utils/evoluDebugValue";
import {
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
} from "@linky-fit/ui";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AppScreen } from "../navigation/AppScreen";

const PREVIEW_ROW_COUNT = 2;
const HISTORY_BATCH_SIZE = 50;

type CurrentRow = Record<string, JsonValue>;

const visibleColumns = (row: CurrentRow) =>
  Object.entries(row).filter(([key]) => key !== "createdAt");

function CurrentTable({
  tableName,
  rows,
}: {
  readonly tableName: string;
  readonly rows: ReadonlyArray<CurrentRow>;
}) {
  return (
    <DataTable
      accessibilityLabel={tableName}
      columns={visibleColumns(rows[0] ?? {}).map(([key]) => ({
        key,
        label: key,
      }))}
      rows={rows.map((row, index) => ({
        key: String(index),
        cells: visibleColumns(row).map(([key, value]) => (
          <DataValue
            key={key}
            value={formatEvoluDebugValue(tableName, key, value)}
          />
        )),
      }))}
    />
  );
}

/** Up to 100 rows of each table in the shards the store reads, with the shard rotation tools. */
export function EvoluCurrentDataScreen() {
  const { t } = useTranslation();
  const evolu = useLinkyEvolu();
  const { evoluShards, requestRotateShard, rotatingShardScope } =
    useEvoluSettings();
  const [data, setData] = useState<Awaited<
    ReturnType<typeof loadEvoluCurrentData>
  > | null>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  useEffect(() => {
    void loadEvoluCurrentData(evolu).then(setData);
  }, [evolu]);
  const sections = useMemo(
    () =>
      Object.entries(data ?? {})
        .map(([tableName, rows]) => ({
          tableName,
          scope: scopeOfTable(tableName),
          rows: filterRowsToVisibleShards(
            tableName,
            rows,
            evoluShards,
            readRowOwnerId,
          ),
        }))
        .filter(({ scope, rows }) => scope !== null || rows.length > 0),
    [data, evoluShards],
  );
  return (
    <AppScreen route={{ kind: "evoluCurrentData" }}>
      {data === null ? (
        <LoadingState label={t("loading")} />
      ) : (
        <Stack gap="$lg" testID="evolu-current-data">
          <Section title={t("evoluShards")}>
            {evoluShards.map((shard) => (
              <Card key={shard.scope} gap="$xs">
                <Row justifyContent="space-between" flexWrap="wrap" gap="$sm">
                  <Text variant="label" flexShrink={1}>
                    {shard.scope}
                  </Text>
                  {shard.rotates ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={rotatingShardScope === shard.scope}
                      disabled={rotatingShardScope !== null}
                      onPress={() => void requestRotateShard(shard.scope)}
                    >
                      {t("evoluShardRotate").replace("{scope}", shard.scope)}
                    </Button>
                  ) : (
                    <Text variant="label" color="$colorMuted">
                      {t("evoluShardFixed")}
                    </Text>
                  )}
                </Row>
                <ListRow title={t("evoluShardIndex")} value={shard.index} />
                <ListRow
                  title={t("evoluShardVisibleCount")}
                  value={shard.visibleOwnerIds.length}
                />
                <ListRow
                  title={t("evoluShardOwner")}
                  trailing={<DataValue value={shard.ownerId} />}
                />
              </Card>
            ))}
          </Section>
          {sections.map(({ tableName, scope, rows }) => {
            const shard = evoluShards.find((entry) => entry.scope === scope);
            const isExpanded = expanded[tableName] === true;
            const visible = isExpanded
              ? rows
              : rows.slice(0, PREVIEW_ROW_COUNT);
            return (
              <Section key={tableName} title={tableName}>
                <Card gap="$xs">
                  <ListRow title={t("evoluTotalRows")} value={rows.length} />
                  {shard ? (
                    <ListRow
                      title={t("evoluShardIndex")}
                      value={`${shard.scope} / ${shard.index}`}
                    />
                  ) : null}
                  {rows.length > 0 ? (
                    <CurrentTable tableName={tableName} rows={visible} />
                  ) : (
                    <EmptyState title={t("evoluNoDataYet")} />
                  )}
                  {rows.length > PREVIEW_ROW_COUNT ? (
                    <Row flexWrap="wrap" justifyContent="space-between">
                      <Text variant="label" color="$colorMuted">
                        {isExpanded
                          ? t("evoluShowingAllRows")
                          : t("evoluShowingPreviewRows").replace(
                              "{count}",
                              String(visible.length),
                            )}
                      </Text>
                      <Button
                        size="sm"
                        variant="secondary"
                        onPress={() =>
                          setExpanded((current) => ({
                            ...current,
                            [tableName]: !isExpanded,
                          }))
                        }
                      >
                        {isExpanded
                          ? t("evoluHideSectionDetail")
                          : t("evoluShowSectionDetail").replace(
                              "{count}",
                              String(rows.length - visible.length),
                            )}
                      </Button>
                    </Row>
                  ) : null}
                </Card>
              </Section>
            );
          })}
        </Stack>
      )}
    </AppScreen>
  );
}

/** The change history of the owners this device syncs, newest first, by table. */
export function EvoluHistoryDataScreen() {
  const { t } = useTranslation();
  const evolu = useLinkyEvolu();
  const syncOwnerIds = useSyncOwnerIds();
  const [rows, setRows] = useState<EvoluHistoryRow[] | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [table, setTable] = useState<string | null>(null);
  useEffect(() => {
    void loadEvoluHistoryData(evolu, HISTORY_BATCH_SIZE, 0).then((first) => {
      setRows(first);
      setHasMore(first.length === HISTORY_BATCH_SIZE);
    });
  }, [evolu]);
  const visible = useMemo(
    () => historyRowsOfOwners(rows ?? [], syncOwnerIds),
    [rows, syncOwnerIds],
  );
  const tables = useMemo(
    () => [...new Set(visible.map((row) => row.table).filter(Boolean))].sort(),
    [visible],
  );
  const shown = table ? visible.filter((row) => row.table === table) : visible;
  const loadMore = useCallback(async () => {
    if (loadingMore || !hasMore || rows === null) return;
    setLoadingMore(true);
    try {
      const more = await loadEvoluHistoryData(
        evolu,
        HISTORY_BATCH_SIZE,
        rows.length,
      );
      setRows([...rows, ...more]);
      setHasMore(more.length === HISTORY_BATCH_SIZE);
    } finally {
      setLoadingMore(false);
    }
  }, [evolu, hasMore, loadingMore, rows]);
  return (
    <AppScreen route={{ kind: "evoluHistoryData" }}>
      {rows === null ? (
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
              {tables.map((name) => (
                <Chip
                  key={name}
                  label={name}
                  selected={table === name}
                  onPress={() => setTable(name)}
                />
              ))}
            </Row>
          ) : null}
          {shown.length > 0 ? (
            <DataTable
              accessibilityLabel={t("evoluHistory")}
              columns={[
                { key: "table", label: t("evoluTable") },
                { key: "column", label: t("evoluColumn") },
                { key: "id", label: t("evoluId") },
                { key: "value", label: t("evoluValue"), span: 2 },
                { key: "timestamp", label: t("evoluTimestamp") },
              ]}
              rows={shown.map((row, index) => ({
                key: String(index),
                cells: [
                  row.table,
                  row.column,
                  <DataValue
                    key="id"
                    value={row.id}
                    previewLength={row.id.length}
                  />,
                  <DataValue
                    key="value"
                    value={formatEvoluDebugValue(
                      row.table,
                      row.column,
                      row.value,
                    )}
                  />,
                  row.timestamp,
                ],
              }))}
            />
          ) : (
            <EmptyState title={t("evoluNoDataYet")} />
          )}
          {hasMore ? (
            <Button
              alignSelf="center"
              variant="secondary"
              loading={loadingMore}
              onPress={() => void loadMore()}
            >
              {t("loadMore")}
            </Button>
          ) : rows.length > 0 ? (
            <Text textAlign="center" color="$colorMuted">
              {t("allRecordsLoaded")}
            </Text>
          ) : null}
        </Stack>
      )}
    </AppScreen>
  );
}
