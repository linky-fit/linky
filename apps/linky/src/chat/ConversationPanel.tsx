import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  EmptyState,
  Text,
  IconButton,
  type MessageLift,
  shadow,
  size,
  space,
  Stack,
  VirtualList,
  type VirtualListHandle,
  type VirtualListProps,
} from "@linky-fit/ui";
import {
  type RefObject,
  useCallback,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { Platform, type ScrollViewProps } from "react-native";
import { useDerivedValue } from "react-native-reanimated";
import { ChatColumn, ChatScrollView } from "../navigation/keyboard";
import { useKeyboardMoving } from "../navigation/keyboardMotion";

type ConversationPanelProps<T> = Pick<
  VirtualListProps<T>,
  | "testID"
  | "data"
  | "keyOf"
  | "renderItem"
  | "onEndReached"
  | "onViewableKeysChange"
> & {
  readonly lift: MessageLift;
  readonly list: RefObject<VirtualListHandle | null>;
  readonly composer: ReactNode;
  readonly children?: ReactNode;
  readonly quietEmpty?: boolean;
};

/** Banners above a newest-first list, with the composer and jump button docked below. */
export function ConversationPanel<T>({
  lift,
  list,
  composer,
  children,
  quietEmpty,
  testID,
  data,
  keyOf,
  renderItem,
  onEndReached,
  onViewableKeysChange,
}: ConversationPanelProps<T>) {
  const { t } = useTranslation();
  const [away, setAway] = useState(false);
  // A hold can leave active set if the message disappears before its menu opens.
  const menuShown = useDerivedValue(
    () => lift.active.get() && lift.progress.get() > 0,
  );
  const setFrameOffset = useCallback(
    (top: number) => lift.frameOffsetY.set(-top),
    [lift],
  );
  const renderScrollView = useCallback(
    (props: ScrollViewProps) => (
      <ChatScrollView
        {...props}
        onContentInsetTopChange={
          Platform.OS === "android" ? setFrameOffset : undefined
        }
        freeze={menuShown}
      />
    ),
    [menuShown, setFrameOffset],
  );
  const messages = useMemo(
    () => (
      <Stack flex={1} minHeight={0}>
        <VirtualList
          ref={list}
          testID={testID}
          inverted
          gap="xxs"
          gutter="lg"
          data={data}
          keyOf={keyOf}
          renderItem={renderItem}
          renderScrollComponent={renderScrollView}
          onEndReached={onEndReached}
          onViewableKeysChange={onViewableKeysChange}
          onAwayFromStartChange={setAway}
          empty={quietEmpty ? undefined : <EmptyState title={t("chatEmpty")} />}
        />
        {quietEmpty && data.length === 0 ? (
          <Stack
            position="absolute"
            inset={0}
            alignItems="center"
            justifyContent="center"
            pointerEvents="none"
          >
            <Text color="$colorMuted" variant="label" fontWeight="$regular">
              {t("chatEmpty")}
            </Text>
          </Stack>
        ) : null}
      </Stack>
    ),
    [
      list,
      testID,
      data,
      keyOf,
      renderItem,
      renderScrollView,
      quietEmpty,
      onEndReached,
      onViewableKeysChange,
      t,
    ],
  );
  return (
    <Stack testID="chat-panel" flex={1} minHeight={0} gap="$none">
      {children}
      <ChatColumn
        list={messages}
        composer={
          <>
            <ScrollToLatestButton
              away={away}
              onPress={() => list.current?.scrollToStart()}
            />
            {composer}
          </>
        }
      />
    </Stack>
  );
}

/** Scrolls back to the newest message once the list is scrolled away from it. */
function ScrollToLatestButton({
  away,
  onPress,
}: {
  readonly away: boolean;
  readonly onPress: () => void;
}) {
  const { t } = useTranslation();
  // Android reports the keyboard's padding as scroll while it animates, which reads as scrolled away.
  const keyboardMoving = useKeyboardMoving();
  if (!away || keyboardMoving) return null;
  return (
    <Stack
      position="absolute"
      right="$lg"
      top="$none"
      y={-(size.control + space.md)}
      zIndex="$sticky"
    >
      <IconButton
        icon="ChevronDown"
        variant="secondary"
        accessibilityLabel={t("chatScrollToLatest")}
        testID="chat-scroll-latest"
        boxShadow={shadow.raised}
        onPress={onPress}
      />
    </Stack>
  );
}
