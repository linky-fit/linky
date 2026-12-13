import { useEffect, useState } from "react";
import * as E from "../../lib/emojiSearch";
import type { Lang } from "../../utils/lang";

export const useEmojiSearchIndex = (enabled: boolean, lang: Lang) => {
  const [st, set] = useState<{ i: E.EmojiSearchIndex; l: Lang } | null>(null);
  const ready = st?.l === lang;
  useEffect(() => {
    if (!enabled || ready) return;
    let on = true;
    E.loadEmojiSearchIndex(lang).then(
      (i) => on && set({ i, l: lang }),
      () => {},
    );
    return () => void (on = false);
  }, [enabled, ready, lang]);
  return ready ? st.i : null;
};
