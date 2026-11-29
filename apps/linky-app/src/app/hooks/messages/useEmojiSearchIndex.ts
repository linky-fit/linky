import { useEmojiSearchIndex as useCoreEmojiSearchIndex } from "@linky-fit/linky-core/react/messages/useEmojiSearchIndex";
import { useTranslation } from "../shell";

/** The emoji search index in the user's language; see the core hook. */
export const useEmojiSearchIndex = (enabled: boolean) =>
  useCoreEmojiSearchIndex(enabled, useTranslation().lang);
