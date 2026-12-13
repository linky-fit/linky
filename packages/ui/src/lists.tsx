import {
  useCallback,
  useContext,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
  type Ref,
} from "react";
import {
  FlatList,
  Platform,
  View as NativeView,
  type FlatListProps,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { View } from "tamagui";
import { Pressable } from "./controls";
import { Avatar, Pill } from "./display";
import { Icon, type IconName } from "./icons";
import { Caption, Row, Stack, Text } from "./layout";
import { GroupedSectionContext, toneColors } from "./styles";
import { space, type Tone } from "./tokens";
import { useTourTarget } from "./tour-hooks";

import { MeasuredCell } from "./list-cell";

export interface ListRowProps {
  title: ReactNode;
  wrapTitle?: boolean | undefined;
  description?: ReactNode;
  meta?: string | undefined;
  icon?: IconName | undefined;
  iconTone?: Tone | undefined;
  leading?: ReactNode;
  value?: string | number | undefined;
  trailing?: ReactNode;
  action?: ReactNode;
  onPress?: (() => void) | undefined;
  chevron?: boolean | undefined;
  selected?: boolean | undefined;
  active?: boolean | undefined;
  expanded?: boolean | undefined;
  destructive?: boolean | undefined;
  disabled?: boolean | undefined;
  accessibilityLabel?: string | undefined;
  testID?: string | undefined;
  tourTarget?: string | undefined;
}

export function ListRow(p: ListRowProps) {
  const grouped = useContext(GroupedSectionContext);
  const target = useTourTarget(p.tourTarget);
  const embedded = p.action !== undefined;
  const active = Boolean(p.active);
  const chevron = p.chevron ?? p.onPress !== undefined;
  const Frame = p.onPress ? Pressable : Row;
  const bg = active ? "$accentSoft" : "$transparent";
  const hi = p.onPress && !active && !embedded ? "$neutralSoft" : bg;
  const titleColor = p.destructive
    ? "$dangerText"
    : active
      ? "$accentText"
      : "$color";
  const frame = (
    <Frame
      ref={embedded ? undefined : target}
      testID={embedded ? undefined : p.testID}
      onPress={p.onPress}
      disabled={Boolean(p.disabled)}
      aria-label={p.accessibilityLabel}
      aria-pressed={
        p.onPress && p.selected !== undefined ? p.selected : undefined
      }
      aria-current={active ? "true" : undefined}
      aria-expanded={p.expanded}
      gap="$md"
      minHeight="$controlLg"
      marginHorizontal={embedded ? "$none" : -space.md}
      paddingLeft="$md"
      paddingRight={embedded ? "$none" : "$md"}
      paddingVertical="$sm"
      borderRadius={grouped ? "$none" : "$control"}
      backgroundColor={bg}
      hoverStyle={{ backgroundColor: hi }}
      pressStyle={{ backgroundColor: hi }}
    >
      {p.icon && p.iconTone ? (
        <View
          padding="$sm"
          borderRadius="$control"
          backgroundColor={toneColors[p.iconTone].background}
        >
          <Icon name={p.icon} color={toneColors[p.iconTone].color} />
        </View>
      ) : p.icon ? (
        <Icon name={p.icon} size="sm" color="$colorMuted" />
      ) : (
        p.leading
      )}
      <Stack flex={1} gap="$xxs">
        <Row gap="$sm" alignItems="baseline">
          {typeof p.title === "string" ? (
            <Text
              flex={1}
              color={titleColor}
              numberOfLines={p.wrapTitle ? 0 : 1}
            >
              {p.title}
            </Text>
          ) : (
            <Stack flex={1}>{p.title}</Stack>
          )}
          {p.meta ? <Caption flexShrink={0}>{p.meta}</Caption> : null}
        </Row>
        {typeof p.description === "string" ? (
          <Caption numberOfLines={2}>{p.description}</Caption>
        ) : (
          p.description
        )}
      </Stack>
      {p.value !== undefined || p.trailing ? (
        <Row flexShrink={0} maxWidth="50%" justifyContent="flex-end">
          {p.value === undefined ? null : (
            <Text
              variant="label"
              fontWeight="$regular"
              color="$colorMuted"
              numberOfLines={1}
              flexShrink={1}
              aria-label={
                !p.onPress && typeof p.title === "string" ? p.title : undefined
              }
            >
              {p.value}
            </Text>
          )}
          {p.trailing}
        </Row>
      ) : null}
      {p.selected ? (
        <Icon name="Check" color="$accent" />
      ) : chevron ? (
        <Icon name="ChevronRight" size="sm" color="$colorMuted" />
      ) : null}
    </Frame>
  );
  if (!embedded) return frame;
  return (
    <Row
      ref={target}
      testID={p.testID}
      gap="$md"
      marginHorizontal={-space.md}
      paddingRight="$md"
      borderRadius={grouped ? "$none" : "$control"}
      hoverStyle={p.onPress ? { backgroundColor: "$neutralSoft" } : null}
    >
      <Stack flex={1} minWidth={0}>
        {frame}
      </Stack>
      {p.action}
    </Row>
  );
}

export interface ContactRowProps {
  name: string;
  avatarName?: string | undefined;
  avatarUri?: string | undefined;
  avatarIcon?: IconName | undefined;
  status?: string | undefined;
  preview?: ReactNode;
  time?: string | undefined;
  unread?: boolean | undefined;
  badge?: string | undefined;
  selected?: boolean | undefined;
  onPress: () => void;
  accessibilityLabel?: string | undefined;
}
export const ContactRow = (p: ContactRowProps) => (
  <ListRow
    leading={
      <Avatar
        name={p.avatarName ?? p.name}
        uri={p.avatarUri}
        icon={p.avatarIcon}
        indicator={p.unread ? "accent" : undefined}
      />
    }
    title={
      <Row gap="$sm">
        <Text
          fontWeight="$semibold"
          color={p.selected ? "$accentText" : "$colorStrong"}
          numberOfLines={1}
          flexShrink={1}
        >
          {p.name}
        </Text>
        {p.badge ? <Pill label={p.badge} tone="warning" size="sm" /> : null}
        {p.status ? (
          <Caption
            numberOfLines={1}
            flexBasis={0}
            flexGrow={1}
            minWidth={0}
            dir="auto"
          >
            {p.status}
          </Caption>
        ) : null}
      </Row>
    }
    description={p.preview}
    meta={p.time}
    chevron={false}
    active={p.selected}
    onPress={p.onPress}
    accessibilityLabel={p.accessibilityLabel ?? p.name}
  />
);

export interface VirtualListHandle {
  scrollToStart: (options?: { animated?: boolean }) => void;
  scrollToKey: (key: string, options?: { animated?: boolean }) => void;
}
export interface VirtualListProps<T> {
  data: ReadonlyArray<T>;
  keyOf: (item: T) => string;
  renderItem: (item: T) => ReactElement | null;
  header?: ReactElement | undefined;
  empty?: ReactElement | undefined;
  footer?: ReactElement | undefined;
  bottomInset?: number | undefined;
  inverted?: boolean | undefined;
  onEndReached?: (() => void) | undefined;
  onAwayFromStartChange?: ((away: boolean) => void) | undefined;
  onViewableKeysChange?: ((keys: ReadonlyArray<string>) => void) | undefined;
  renderScrollComponent?: FlatListProps<T>["renderScrollComponent"] | undefined;
  gap?: "none" | "xxs" | "xs" | undefined;
  gutter?: "lg" | "xl" | undefined;
  ref?: Ref<VirtualListHandle> | undefined;
  testID?: string | undefined;
}

const ON_SCREEN = [
  { itemVisiblePercentThreshold: 50 },
  { viewAreaCoveragePercentThreshold: 50 },
];
const LIST_STYLE = { flex: 1 } as const;

export function VirtualList<T>({ ref, ...p }: VirtualListProps<T>) {
  const { data, keyOf, renderItem, inverted = false } = p;
  const listRef = useRef<FlatList<T>>(null);
  const st = useRef({
    away: false,
    startOffset: 0,
    fromStart: 0,
    following: true,
    seekingStart: false,
    rows: 0,
    list: 0,
  });
  const [following, setFollowing] = useState(true);
  const [overflowing, setOverflowing] = useState(false);
  const cbs = useRef({
    viewable: p.onViewableKeysChange,
    away: p.onAwayFromStartChange,
  });
  useEffect(() => {
    cbs.current = {
      viewable: p.onViewableKeysChange,
      away: p.onAwayFromStartChange,
    };
  });
  const measure = useCallback((part: "rows" | "list", len: number) => {
    st.current[part] = len;
    setOverflowing(st.current.rows > st.current.list);
  }, []);
  const viewabilityPairs = useMemo<
    NonNullable<FlatListProps<T>["viewabilityConfigCallbackPairs"]>
  >(() => {
    const byRule = ON_SCREEN.map((): ReadonlyArray<string> => []);
    return ON_SCREEN.map((viewabilityConfig, rule) => ({
      viewabilityConfig,
      onViewableItemsChanged: ({ viewableItems }) => {
        byRule[rule] = viewableItems.flatMap(({ key }) => (key ? [key] : []));
        cbs.current.viewable?.([...new Set(byRule.flat())]);
      },
    }));
  }, []);

  const tracksStart = inverted || p.onAwayFromStartChange !== undefined;
  useImperativeHandle(
    ref,
    () => ({
      scrollToStart: (opts) => {
        if (tracksStart && st.current.fromStart < 1) return;
        const animated = opts?.animated ?? true;
        st.current.seekingStart = tracksStart && !animated;
        listRef.current?.scrollToOffset({
          offset: st.current.startOffset,
          animated,
        });
      },
      scrollToKey: (key, opts) => {
        const index = data.findIndex((item) => keyOf(item) === key);
        if (index < 0) return;
        st.current.seekingStart = false;
        listRef.current?.scrollToIndex({
          index,
          viewPosition: 0.5,
          animated: opts?.animated ?? true,
        });
      },
    }),
    [data, keyOf, tracksStart],
  );

  const onScroll = useMemo(
    () =>
      tracksStart
        ? (e: NativeSyntheticEvent<NativeScrollEvent>) => {
            const s = st.current;
            const startOffset = -(e.nativeEvent.contentInset?.top ?? 0);
            const fromStart = e.nativeEvent.contentOffset.y - startOffset;
            s.startOffset = startOffset;
            s.fromStart = fromStart;
            if (s.seekingStart) {
              if (fromStart < 1) s.seekingStart = false;
              else
                listRef.current?.scrollToOffset({
                  offset: startOffset,
                  animated: false,
                });
            }
            const follows = fromStart <= 80;
            if (follows !== s.following) {
              s.following = follows;
              setFollowing(follows);
            }
            const away = fromStart > 160;
            if (away !== s.away) {
              s.away = away;
              cbs.current.away?.(away);
            }
          }
        : undefined,
    [tracksStart],
  );
  const contentContainerStyle = useMemo(
    () => ({
      paddingHorizontal: space[p.gutter ?? "xl"],
      paddingTop: space.lg,
      paddingBottom: space.lg + (p.bottomInset ?? 0),
      gap: space[p.gap ?? "xs"],
    }),
    [p.bottomInset, p.gap, p.gutter],
  );
  const maintainVisibleContentPosition = useMemo(
    () =>
      inverted && overflowing && !following
        ? { minIndexForVisible: 0 }
        : undefined,
    [following, inverted, overflowing],
  );

  return (
    <FlatList
      ref={listRef}
      testID={p.testID}
      data={data}
      keyExtractor={keyOf}
      renderItem={useCallback(
        ({ item }: { item: T }) => renderItem(item),
        [renderItem],
      )}
      ListHeaderComponent={p.header}
      ListEmptyComponent={useMemo(
        () => (p.empty ? <NativeView>{p.empty}</NativeView> : undefined),
        [p.empty],
      )}
      ListFooterComponent={p.footer}
      inverted={inverted}
      renderScrollComponent={p.renderScrollComponent}
      onEndReached={p.onEndReached}
      onEndReachedThreshold={1}
      onScroll={onScroll}
      onScrollBeginDrag={
        tracksStart
          ? () => {
              st.current.seekingStart = false;
            }
          : undefined
      }
      viewabilityConfigCallbackPairs={
        p.onViewableKeysChange ? viewabilityPairs : undefined
      }
      CellRendererComponent={p.onViewableKeysChange ? MeasuredCell : undefined}
      scrollEventThrottle={tracksStart ? 16 : undefined}
      onScrollToIndexFailed={({ averageItemLength, index }) => {
        listRef.current?.scrollToOffset({
          offset: averageItemLength * index,
          animated: false,
        });
        setTimeout(
          () =>
            listRef.current?.scrollToIndex({
              index,
              viewPosition: 0.5,
              animated: true,
            }),
          100,
        );
      }}
      onLayout={
        inverted
          ? (e) => measure("list", e.nativeEvent.layout.height)
          : undefined
      }
      onContentSizeChange={
        inverted
          ? (_, h) => {
              measure("rows", h);
              if (st.current.following && st.current.fromStart >= 1)
                listRef.current?.scrollToOffset({
                  offset: st.current.startOffset,
                  animated: true,
                });
            }
          : undefined
      }
      maintainVisibleContentPosition={maintainVisibleContentPosition}
      style={LIST_STYLE}
      contentContainerStyle={contentContainerStyle}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      removeClippedSubviews={Platform.OS === "android"}
      initialNumToRender={12}
      maxToRenderPerBatch={8}
      windowSize={7}
    />
  );
}
