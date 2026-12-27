import {
  getEmojiShortcodeQuery,
  getEmoticonMatch,
  replaceWithEmoji,
  searchEmojis,
} from "@linky-fit/linky-core/lib/emojiSearch";
import { useEmojiSearchIndex } from "@linky-fit/linky-core/react/messages/useEmojiSearchIndex";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { EmojiPicker, Stack, type MessageInputHandle } from "@linky-fit/ui";
import { useMemo, useState, type RefObject } from "react";

const EMOJI_SUGGESTION_LIMIT = 8;

export function useComposerText(
  draft: string,
  setDraft: (text: string) => void,
  inputRef: RefObject<MessageInputHandle | null>,
) {
  const { lang, t } = useTranslation();
  const [caret, setCaret] = useState(draft.length);
  const emoticon = useMemo(
    () => getEmoticonMatch(draft, caret),
    [caret, draft],
  );
  const emojiShortcode = useMemo(
    () => (emoticon ? null : getEmojiShortcodeQuery(draft, caret)),
    [caret, draft, emoticon],
  );
  const emojiIndex = useEmojiSearchIndex(emojiShortcode !== null, lang);
  const emojiSuggestions = useMemo(() => {
    if (emoticon) return [emoticon.emoji];
    return emojiShortcode && emojiIndex
      ? searchEmojis(emojiIndex, emojiShortcode.query, EMOJI_SUGGESTION_LIMIT)
      : [];
  }, [emojiIndex, emojiShortcode, emoticon]);

  const replace = (next: { caret: number; value: string }) => {
    setDraft(next.value);
    setCaret(next.caret);
    inputRef.current?.focus();
  };
  const selectEmoji = (emoji: string) => {
    const range = emoticon ?? emojiShortcode;
    if (range) replace(replaceWithEmoji(draft, range, emoji));
  };

  const emojiPicker =
    emojiSuggestions.length > 0 ? (
      <Stack
        paddingVertical="$xs"
        paddingHorizontal="$md"
        borderRadius="$control"
        backgroundColor="$surfaceRaised"
      >
        <EmojiPicker
          accessibilityLabel={t("chatEmojiSuggestions")}
          emojis={emojiSuggestions}
          onSelect={selectEmoji}
        />
      </Stack>
    ) : null;
  return { caret, setCaret, replace, emojiPicker };
}
