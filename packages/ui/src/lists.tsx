import { useContext } from "react";
import type { ReactElement, ReactNode } from "react";
import { FlatList } from "react-native";
import { Pressable } from "./controls";
import { Avatar, Pill } from "./display";
import { Icon } from "./icons";
import type { IconName } from "./icons";
import { GroupedSectionContext } from "./grouped-section";
import { Row, Stack, Text } from "./layout";
import { View } from "tamagui";
import { toneColors } from "./styles";
import { space } from "./tokens";
import type { Tone } from "./tokens";

export interface ListRowProps {
  title: ReactNode;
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
}

/**
 * The single row primitive: settings links, options, transactions, mints and relays.
 * Its content lines up with the surrounding content; the press and selection highlight extends `$md` past it on both sides.
 */
export function ListRow({ action, testID, ...props }: ListRowProps) {
  const grouped = useContext(GroupedSectionContext);
  if (action === undefined) return <ListRowFrame testID={testID} {...props} />;
  // A button can't hold the action's button, so the row around both carries the highlight.
  return (
    <Row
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

function ListRowFrame({
  title,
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
}: Omit<ListRowProps, "action"> & {
  /** Inside a row with an action, which owns the margin and the highlight. */
  embedded?: boolean;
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
      <Stack flex={1} gap="$xxs">
        <Row gap="$sm" alignItems="baseline">
          {typeof title === "string" ? (
            <Text flex={1} color={titleColor} numberOfLines={1}>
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
        <Avatar
          name={avatarName ?? name}
          uri={avatarUri}
          icon={avatarIcon}
          indicator={unread ? "accent" : undefined}
        />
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

export interface VirtualListProps<T> {
  data: ReadonlyArray<T>;
  keyOf: (item: T) => string;
  renderItem: (item: T) => ReactElement | null;
  /** Scrolls above the rows, e.g. a filter. */
  header?: ReactElement | undefined;
  /** Shown instead of the rows while `data` is empty. */
  empty?: ReactElement | undefined;
  /** Scrolls below the rows, e.g. an action that concerns all of them. */
  footer?: ReactElement | undefined;
  /** Room kept below the last row, e.g. for a `FloatingActionButton`. */
  bottomInset?: number | undefined;
  testID?: string | undefined;
}

/**
 * A page body of `ListRow`s that renders only the rows near the screen, for
 * lists that can run to thousands, e.g. contacts. It fills its parent, scrolls
 * itself and keeps the page gutter.
 */
export function VirtualList<T>({
  data,
  keyOf,
  renderItem,
  header,
  empty,
  footer,
  bottomInset = 0,
  testID,
}: VirtualListProps<T>) {
  return (
    <FlatList
      testID={testID}
      data={data}
      keyExtractor={keyOf}
      renderItem={({ item }) => renderItem(item)}
      ListHeaderComponent={header}
      ListEmptyComponent={empty}
      ListFooterComponent={footer}
      style={{ flex: 1 }}
      contentContainerStyle={{
        paddingHorizontal: space.xl,
        paddingTop: space.lg,
        paddingBottom: space.lg + bottomInset,
        gap: space.xs,
      }}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      initialNumToRender={16}
      maxToRenderPerBatch={16}
      windowSize={9}
    />
  );
}
