import type { ChatMessageViewModel } from "@linky-fit/linky-core/lib/chatMessageViewModels";
import { VirtualList, type VirtualListHandle } from "@linky-fit/ui";
import { memo, useCallback, type ReactElement, type Ref } from "react";
import type { ScrollViewProps } from "react-native";
import type { SharedValue } from "react-native-reanimated";
import { ChatScrollView } from "../navigation/keyboard";

const keyOfRow = (viewModel: ChatMessageViewModel) => viewModel.message.id;

/** The conversation's messages, newest at the bottom; re-renders only when its rows or their shared props change. */
export const ChatMessageList = memo(function ChatMessageList({
  listRef,
  rows,
  renderRow,
  empty,
  onEndReached,
  onAwayFromStartChange,
  onViewableKeysChange,
  onContentInsetTopChange,
  freeze,
}: {
  readonly listRef: Ref<VirtualListHandle>;
  /** Newest first. */
  readonly rows: ReadonlyArray<ChatMessageViewModel>;
  readonly renderRow: (viewModel: ChatMessageViewModel) => ReactElement;
  readonly empty: ReactElement;
  readonly onEndReached: () => void;
  readonly onAwayFromStartChange: (away: boolean) => void;
  readonly onViewableKeysChange: (keys: ReadonlyArray<string>) => void;
  /** Android's keyboard-aware scroll view moves the rows by this inset outside their measured position. */
  readonly onContentInsetTopChange?: ((top: number) => void) | undefined;
  /** True while a message's lifted menu is up, which holds the list still as the keyboard leaves. */
  readonly freeze: SharedValue<boolean>;
}) {
  const renderScrollView = useCallback(
    (props: ScrollViewProps) => (
      <ChatScrollView
        {...props}
        onContentInsetTopChange={onContentInsetTopChange}
        freeze={freeze}
      />
    ),
    [freeze, onContentInsetTopChange],
  );
  return (
    <VirtualList
      ref={listRef}
      testID="chat-messages"
      inverted
      gap="xxs"
      gutter="lg"
      data={rows}
      keyOf={keyOfRow}
      renderScrollComponent={renderScrollView}
      onEndReached={onEndReached}
      onAwayFromStartChange={onAwayFromStartChange}
      onViewableKeysChange={onViewableKeysChange}
      empty={empty}
      renderItem={renderRow}
    />
  );
});
