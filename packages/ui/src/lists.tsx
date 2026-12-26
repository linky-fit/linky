import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { ReactElement, ReactNode, Ref } from "react";
import { FlatList, Platform, View as NativeView } from "react-native";
import type {
  FlatListProps,
  NativeScrollEvent,
  NativeSyntheticEvent,
} from "react-native";
import { Pressable } from "./controls";
import { Avatar, GroupAvatar, Pill } from "./display";
import type { AvatarProps } from "./display";
import { MeasuredCell } from "./list-cell";
import { Icon } from "./icons";
import type { IconName } from "./icons";
import { GroupedSectionContext } from "./grouped-section";
import { Row, Stack, Text } from "./layout";
import { View } from "tamagui";
import { focusRingInset, toneColors } from "./styles";
import { useTourTarget } from "./tour-hooks";
import { duration, space } from "./tokens";
import type { Tone } from "./tokens";

export interface ListRowProps {
  title: ReactNode;
  wrapTitle?: boolean | undefined;
  description?: ReactNode;
  /** Small text above the trailing slot, e.g. a time. */
  meta?: string | undefined;
  /** A muted icon before the title; use `leading` for anything else. */
  icon?: IconName | undefined;
  /** Sets the icon on a tinted badge of this tone, e.g. for a hub's destinations. */
  iconTone?: Tone | undefined;
  leading?: ReactNode;
  /** Muted text at the end of the row, e.g. a setting's current value; on non-pressable rows, a string title also labels it. */
  value?: string | number | undefined;
  trailing?: ReactNode;
  /** A control beside the row, outside its press target, e.g. a button next to a row that opens something else. */
  action?: ReactNode;
  onPress?: (() => void) | undefined;
  /** Defaults to true for pressable rows. */
  chevron?: boolean | undefined;
  /** The chosen option among others: a check mark replaces the chevron. */
  selected?: boolean | undefined;
  /** The item open beside the list, e.g. the conversation in the detail pane: the row is highlighted. */
  active?: boolean | undefined;
  /** Marks a row that shows or hides details below it. */
  expanded?: boolean | undefined;
  destructive?: boolean | undefined;
  disabled?: boolean | undefined;
  accessibilityLabel?: string | undefined;
  testID?: string | undefined;
  /** Registers the row as this tour target. */
  tourTarget?: string | undefined;
}

function ListRowInner({
  action,
  testID,
  target,
  ...props
}: Omit<ListRowProps, "tourTarget"> & {
  readonly target?: ((node: object | null) => void) | undefined;
}) {
  const grouped = useContext(GroupedSectionContext);
  if (action === undefined)
    return <ListRowFrame ref={target} testID={testID} {...props} />;
  // A button can't hold the action's button, so the row around both carries the highlight.
  return (
    <Row
      ref={target}
      testID={testID}
      alignItems="center"
      gap="$md"
      marginHorizontal={-space.md}
      paddingRight="$md"
      borderRadius={grouped ? "$none" : "$control"}
      hoverStyle={props.onPress ? { backgroundColor: "$neutralSoft" } : null}
    >
      <Stack flex={1} minWidth={0}>
        <ListRowFrame {...props} embedded />
      </Stack>
      {action}
    </Row>
  );
}

function TourListRow({
  tourTarget,
  ...props
}: ListRowProps & { readonly tourTarget: string }) {
  const target = useTourTarget(tourTarget);
  return <ListRowInner target={target} {...props} />;
}

/**
 * The single row primitive: settings links, options, transactions, mints and relays.
 * Its content lines up with the surrounding content; the press and selection highlight extends `$md` past it on both sides.
 */
export function ListRow({ tourTarget, ...props }: ListRowProps) {
  if (tourTarget === undefined) return <ListRowInner {...props} />;
  return <TourListRow tourTarget={tourTarget} {...props} />;
}

function ListRowFrame({
  title,
  wrapTitle = false,
  description,
  meta,
  icon,
  iconTone,
  leading,
  value,
  trailing,
  onPress,
  chevron = onPress !== undefined,
  selected,
  active = false,
  expanded,
  destructive = false,
  disabled = false,
  accessibilityLabel,
  testID,
  embedded = false,
  ref,
}: Omit<ListRowProps, "action" | "tourTarget"> & {
  /** Inside a row with an action, which owns the margin and the highlight. */
  embedded?: boolean;
  ref?: ((node: object | null) => void) | undefined;
}) {
  const titleColor = destructive
    ? "$dangerText"
    : active
      ? "$accentText"
      : "$color";
  const Frame = onPress ? Pressable : Row;
  const background = active ? "$accentSoft" : "$transparent";
  const highlight =
    onPress && !active && !embedded ? "$neutralSoft" : background;
  const grouped = useContext(GroupedSectionContext);
  return (
    <Frame
      ref={ref}
      testID={testID}
      onPress={onPress}
      disabled={disabled}
      aria-label={accessibilityLabel}
      aria-pressed={onPress && selected !== undefined ? selected : undefined}
      aria-current={active ? "true" : undefined}
      aria-expanded={expanded}
      gap="$md"
      minHeight="$controlLg"
      marginHorizontal={embedded ? "$none" : -space.md}
      paddingLeft="$md"
      paddingRight={embedded ? "$none" : "$md"}
      paddingVertical="$sm"
      borderRadius={grouped ? "$none" : "$control"}
      backgroundColor={background}
      hoverStyle={{ backgroundColor: highlight }}
      pressStyle={{ backgroundColor: highlight }}
      focusVisibleStyle={focusRingInset}
    >
      {icon && iconTone ? (
        <View
          padding="$sm"
          borderRadius="$control"
          backgroundColor={toneColors[iconTone].background}
        >
          <Icon name={icon} color={toneColors[iconTone].color} />
        </View>
      ) : icon ? (
        <Icon name={icon} size="sm" color="$colorMuted" />
      ) : (
        leading
      )}
      <Stack flex={1} minWidth={0} gap="$xxs">
        <Row gap="$sm" alignItems="baseline">
          {typeof title === "string" ? (
            <Text
              flex={1}
              minWidth={0}
              color={titleColor}
              numberOfLines={wrapTitle ? 0 : 1}
            >
              {title}
            </Text>
          ) : (
            <Stack flex={1}>{title}</Stack>
          )}
          {meta ? (
            <Text variant="caption" color="$colorMuted" flexShrink={0}>
              {meta}
            </Text>
          ) : null}
        </Row>
        {typeof description === "string" ? (
          <Text variant="caption" color="$colorMuted" numberOfLines={2}>
            {description}
          </Text>
        ) : (
          description
        )}
      </Stack>
      {value !== undefined || trailing ? (
        <Row flexShrink={0} maxWidth="50%" justifyContent="flex-end">
          {value === undefined ? null : (
            <Text
              variant="label"
              fontWeight="$regular"
              color="$colorMuted"
              numberOfLines={1}
              flexShrink={1}
              aria-label={
                !onPress && typeof title === "string" ? title : undefined
              }
            >
              {value}
            </Text>
          )}
          {trailing}
        </Row>
      ) : null}
      {selected ? (
        <Icon name="Check" color="$accent" />
      ) : chevron ? (
        <Icon name="ChevronRight" size="sm" color="$colorMuted" />
      ) : null}
    </Frame>
  );
}

export interface ContactRowProps {
  name: string;
  /** The name the avatar initials come from, when `name` carries more, e.g. a disambiguating suffix. */
  avatarName?: string | undefined;
  avatarUri?: string | undefined;
  /** Shown in the avatar instead of initials without a photo. */
  avatarIcon?: IconName | undefined;
  /** A group conversation's peers, shown as a `GroupAvatar` instead of the one avatar. */
  avatarPeople?: readonly Pick<AvatarProps, "name" | "uri">[] | undefined;
  /** The contact's own short status, muted after the name. */
  status?: string | undefined;
  preview?: ReactNode;
  time?: string | undefined;
  unread?: boolean | undefined;
  /** A short tag after the name, e.g. "unknown". */
  badge?: string | undefined;
  selected?: boolean | undefined;
  onPress: () => void;
  accessibilityLabel?: string | undefined;
}

export function ContactRow({
  name,
  avatarName,
  avatarUri,
  avatarIcon,
  avatarPeople,
  status,
  preview,
  time,
  unread,
  badge,
  selected,
  onPress,
  accessibilityLabel,
}: ContactRowProps) {
  return (
    <ListRow
      leading={
        avatarPeople ? (
          <GroupAvatar
            people={avatarPeople}
            indicator={unread ? "accent" : undefined}
          />
        ) : (
          <Avatar
            name={avatarName ?? name}
            uri={avatarUri}
            icon={avatarIcon}
            indicator={unread ? "accent" : undefined}
          />
        )
      }
      title={
        <Row gap="$sm">
          <Text
            fontWeight="$semibold"
            color={selected ? "$accentText" : "$colorStrong"}
            numberOfLines={1}
            flexShrink={1}
          >
            {name}
          </Text>
          {badge ? <Pill label={badge} tone="warning" size="sm" /> : null}
          {status ? (
            <Text
              variant="caption"
              color="$colorMuted"
              numberOfLines={1}
              // Takes only the room the name leaves, so a long status never cuts the name.
              flexBasis={0}
              flexGrow={1}
              minWidth={0}
              dir="auto"
            >
              {status}
            </Text>
          ) : null}
        </Row>
      }
      description={preview}
      meta={time}
      chevron={false}
      active={selected}
      onPress={onPress}
      accessibilityLabel={accessibilityLabel ?? name}
    />
  );
}

export interface VirtualListHandle {
  /** Scrolls to the first row: the top, or the bottom of an inverted list. */
  scrollToStart: (options?: { animated?: boolean }) => void;
  /** Scrolls the row with `key` to the middle of the list; `highlight` tints its `VirtualListHighlight` for a moment. */
  scrollToKey: (
    key: string,
    options?: { animated?: boolean; highlight?: boolean },
  ) => void;
}

export interface VirtualListProps<T> {
  data: ReadonlyArray<T>;
  keyOf: (item: T) => string;
  renderItem: (item: T) => ReactElement | null;
  /** Scrolls above the rows, e.g. a filter; below them when inverted. */
  header?: ReactElement | undefined;
  /** Shown instead of the rows while `data` is empty. */
  empty?: ReactElement | undefined;
  /** Scrolls below the rows, e.g. an action that concerns all of them; above them when inverted. */
  footer?: ReactElement | undefined;
  /** Room kept below the last row, e.g. for a `FloatingActionButton`. */
  bottomInset?: number | undefined;
  /**
   * Lays the rows out from the bottom with `data` newest first, like a
   * conversation: the list opens at its first row and keeps its place while
   * rows are added after the last one. On native it also keeps the place of a
   * scrolled-up list when rows are added before the first, and follows them
   * while it is at the start.
   */
  inverted?: boolean | undefined;
  /** Called as the last row nears the screen (the top when inverted), e.g. to load older rows. */
  onEndReached?: (() => void) | undefined;
  /** Called with whether the list has scrolled away from its first row. */
  onAwayFromStartChange?: ((away: boolean) => void) | undefined;
  /**
   * Called with the keys of the rows at least half on screen or covering at
   * least half of it, each time they change; give it for the list's whole
   * life or never.
   */
  onViewableKeysChange?: ((keys: ReadonlyArray<string>) => void) | undefined;
  /** Draws the list's scroll view, e.g. one that moves its rows with the on-screen keyboard. */
  renderScrollComponent?: FlatListProps<T>["renderScrollComponent"] | undefined;
  /** Space between rows. */
  gap?: "none" | "xxs" | "xs" | undefined;
  /** The side gutter. */
  gutter?: "lg" | "xl" | undefined;
  ref?: Ref<VirtualListHandle> | undefined;
  testID?: string | undefined;
}

/** How long a highlighted row stays tinted before it fades. */
const HIGHLIGHT_HOLD_MS = 1200;

type HighlightPhase = "on" | "fading";

/** The row a list highlights, which each row reads on its own so only the highlighted one re-renders. */
const createHighlightStore = () => {
  let current: { key: string; phase: HighlightPhase } | null = null;
  const listeners = new Set<() => void>();
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    phaseOf: (key: string) => (current?.key === key ? current.phase : null),
    set: (next: typeof current) => {
      current = next;
      for (const listener of listeners) listener();
    },
  };
};
type HighlightStore = ReturnType<typeof createHighlightStore>;

/** The highlight phase of the `VirtualList` row around it, and how far the tint reaches past the row's sides. */
const HighlightContext = createContext<{
  phase: HighlightPhase | null;
  bleed: number;
}>({ phase: null, bleed: 0 });

/** A row of a `VirtualList`, which tells its `VirtualListHighlight` once the list highlights it. */
function HighlightCell({
  rowKey,
  store,
  bleed,
  children,
}: {
  rowKey: string;
  store: HighlightStore;
  bleed: number;
  children: ReactElement | null;
}) {
  const phase = useSyncExternalStore(store.subscribe, () =>
    store.phaseOf(rowKey),
  );
  const value = useMemo(() => ({ phase, bleed }), [phase, bleed]);
  return (
    <HighlightContext.Provider value={value}>
      <NativeView>{children}</NativeView>
    </HighlightContext.Provider>
  );
}

/**
 * The part of a `VirtualList` row that `scrollToKey(key, { highlight: true })`
 * tints across the list's width, e.g. the message without the day separator
 * above it. A row without one isn't tinted.
 */
export function VirtualListHighlight({ children }: { children: ReactNode }) {
  const { phase, bleed } = useContext(HighlightContext);
  return (
    <NativeView>
      {phase ? (
        <View
          testID="list-row-highlight"
          pointerEvents="none"
          position="absolute"
          top="$none"
          bottom="$none"
          left={-bleed}
          right={-bleed}
          backgroundColor="$accentSoft"
          opacity={phase === "on" ? 1 : 0}
          transition="base"
          enterStyle={{ opacity: 0 }}
        />
      ) : null}
      {children}
    </NativeView>
  );
}

/** How far from its first row a list counts as scrolled away. */
const AWAY_FROM_START_PX = 160;
/** Within this distance of its first row an inverted list follows new rows. */
const FOLLOW_START_PX = 80;
/** Closer to its first row than this, a list is at its start: an inset between two pixels leaves a fraction. */
const AT_START_PX = 1;
/** A row is on screen when half of it is, or when it covers half the screen, as a row taller than the screen does. */
const ON_SCREEN = [
  { itemVisiblePercentThreshold: 50 },
  { viewAreaCoveragePercentThreshold: 50 },
];

const LIST_STYLE = { flex: 1 } as const;

/**
 * A page body of rows that renders only those near the screen, for lists
 * that can run to thousands, e.g. contacts or a conversation. It fills its
 * parent, scrolls itself and keeps the page gutter.
 */
export function VirtualList<T>({
  data,
  keyOf,
  renderItem,
  header,
  empty,
  footer,
  bottomInset = 0,
  inverted = false,
  onEndReached,
  onAwayFromStartChange,
  onViewableKeysChange,
  renderScrollComponent,
  gap = "xs",
  gutter = "xl",
  ref,
  testID,
}: VirtualListProps<T>) {
  const listRef = useRef<FlatList<T>>(null);
  const [highlight] = useState(createHighlightStore);
  const highlightTimers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(
    () => () => {
      for (const timer of highlightTimers.current) clearTimeout(timer);
    },
    [],
  );
  const awayRef = useRef(false);
  const startOffsetRef = useRef(0);
  const fromStartRef = useRef(0);
  const followingRef = useRef(true);
  const seekingStartRef = useRef(false);
  const [following, setFollowing] = useState(true);
  const lengthsRef = useRef({ rows: 0, list: 0 });
  const [overflowing, setOverflowing] = useState(false);
  const measure = useCallback((part: "rows" | "list", length: number) => {
    lengthsRef.current[part] = length;
    setOverflowing(lengthsRef.current.rows > lengthsRef.current.list);
  }, []);
  const viewableKeysChangeRef = useRef(onViewableKeysChange);
  useEffect(() => {
    viewableKeysChangeRef.current = onViewableKeysChange;
  });
  // FlatList refuses viewability callbacks that change after mount.
  const viewabilityPairs = useMemo<
    NonNullable<FlatListProps<T>["viewabilityConfigCallbackPairs"]>
  >(() => {
    const keysByRule = ON_SCREEN.map((): ReadonlyArray<string> => []);
    return ON_SCREEN.map((viewabilityConfig, rule) => ({
      viewabilityConfig,
      onViewableItemsChanged: ({ viewableItems }) => {
        keysByRule[rule] = viewableItems.flatMap(({ key }) =>
          key ? [key] : [],
        );
        viewableKeysChangeRef.current?.([...new Set(keysByRule.flat())]);
      },
    }));
  }, []);

  const tracksStart = inverted || onAwayFromStartChange !== undefined;
  useImperativeHandle(
    ref,
    () => ({
      scrollToStart: (options) => {
        // A list already there stays: its start may be moving with an inset, and the offset known here would take it back.
        if (tracksStart && fromStartRef.current < AT_START_PX) return;
        const animated = options?.animated ?? true;
        seekingStartRef.current = tracksStart && !animated;
        listRef.current?.scrollToOffset({
          offset: startOffsetRef.current,
          animated,
        });
      },
      scrollToKey: (key, options) => {
        const index = data.findIndex((item) => keyOf(item) === key);
        if (index < 0) return;
        seekingStartRef.current = false;
        listRef.current?.scrollToIndex({
          index,
          viewPosition: 0.5,
          animated: options?.animated ?? true,
        });
        if (!options?.highlight) return;
        for (const timer of highlightTimers.current) clearTimeout(timer);
        highlight.set({ key, phase: "on" });
        highlightTimers.current = [
          setTimeout(
            () => highlight.set({ key, phase: "fading" }),
            HIGHLIGHT_HOLD_MS,
          ),
          setTimeout(
            () => highlight.set(null),
            HIGHLIGHT_HOLD_MS + duration.base,
          ),
        ];
      },
    }),
    [data, highlight, keyOf, tracksStart],
  );

  const onAwayRef = useRef(onAwayFromStartChange);
  useEffect(() => {
    onAwayRef.current = onAwayFromStartChange;
  });
  const onScroll = useMemo(
    () =>
      tracksStart
        ? (event: NativeSyntheticEvent<NativeScrollEvent>) => {
            const { contentOffset, contentInset } = event.nativeEvent;
            // An iOS keyboard-aware scroll view insets the start by the keyboard, so the first row sits at a negative offset; the web reports no inset.
            const startOffset = -(contentInset?.top ?? 0);
            startOffsetRef.current = startOffset;
            const fromStart = contentOffset.y - startOffset;
            fromStartRef.current = fromStart;
            // A jump to the start aims at the start known then, and a keyboard-aware scroll view may move the start or the list meanwhile; aim again until the list is there.
            if (seekingStartRef.current) {
              if (fromStart < AT_START_PX) seekingStartRef.current = false;
              else
                listRef.current?.scrollToOffset({
                  offset: startOffset,
                  animated: false,
                });
            }
            const follows = fromStart <= FOLLOW_START_PX;
            if (follows !== followingRef.current) {
              followingRef.current = follows;
              setFollowing(follows);
            }
            const away = fromStart > AWAY_FROM_START_PX;
            if (away === awayRef.current) return;
            awayRef.current = away;
            onAwayRef.current?.(away);
          }
        : undefined,
    [tracksStart],
  );

  const stopSeekingStart = useCallback(() => {
    seekingStartRef.current = false;
  }, []);

  const bleed = space[gutter];
  const renderFlatItem = useCallback(
    ({ item }: { item: T }) => (
      <HighlightCell rowKey={keyOf(item)} store={highlight} bleed={bleed}>
        {renderItem(item)}
      </HighlightCell>
    ),
    [bleed, highlight, keyOf, renderItem],
  );
  const emptyComponent = useMemo(
    () => (empty ? <NativeView>{empty}</NativeView> : undefined),
    [empty],
  );
  const contentContainerStyle = useMemo(
    () => ({
      paddingHorizontal: space[gutter],
      paddingTop: space.lg,
      paddingBottom: space.lg + bottomInset,
      gap: space[gap],
    }),
    [bottomInset, gap, gutter],
  );
  const onScrollToIndexFailed = useCallback<
    NonNullable<FlatListProps<T>["onScrollToIndexFailed"]>
  >(
    ({ averageItemLength, index }) => {
      // Rows far off screen are not measured yet: jump near, then retry once they render.
      listRef.current?.scrollToOffset({
        offset: (averageItemLength + space[gap]) * index,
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
    },
    [gap],
  );
  const onLayout = useMemo(
    () =>
      inverted
        ? (event: { nativeEvent: { layout: { height: number } } }) =>
            measure("list", event.nativeEvent.layout.height)
        : undefined,
    [inverted, measure],
  );
  const onContentSizeChange = useMemo(
    () =>
      inverted
        ? (_: number, height: number) => {
            measure("rows", height);
            // Just short of the start, a new row lands partly off screen; bring it in.
            if (followingRef.current && fromStartRef.current >= AT_START_PX)
              listRef.current?.scrollToOffset({
                offset: startOffsetRef.current,
                animated: true,
              });
          }
        : undefined,
    [inverted, measure],
  );
  // Near the start the list follows new rows by keeping its offset; native autoscroll would go to offset 0, past an inset start.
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
      testID={testID}
      data={data}
      keyExtractor={keyOf}
      renderItem={renderFlatItem}
      ListHeaderComponent={header}
      // The list flips its empty state through a `style` prop, which a plain view takes.
      ListEmptyComponent={emptyComponent}
      ListFooterComponent={footer}
      inverted={inverted}
      renderScrollComponent={renderScrollComponent}
      onEndReached={onEndReached}
      onEndReachedThreshold={1}
      onScroll={onScroll}
      onScrollBeginDrag={tracksStart ? stopSeekingStart : undefined}
      viewabilityConfigCallbackPairs={
        onViewableKeysChange ? viewabilityPairs : undefined
      }
      CellRendererComponent={onViewableKeysChange ? MeasuredCell : undefined}
      scrollEventThrottle={tracksStart ? 16 : undefined}
      onScrollToIndexFailed={onScrollToIndexFailed}
      onLayout={onLayout}
      onContentSizeChange={onContentSizeChange}
      // Only rows taller than the list have a place to keep. While they fit, Android can't scroll to keep it, sends no scroll event, and the list reports no rows on screen until one arrives.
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
