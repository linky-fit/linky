import { kvSeededAtom } from "@linky-fit/linky-core/state/platform";
export const shareSuggestionsAtom = kvSeededAtom(
  (kv) => kv.getItem("linky.shareSuggestions") === "1",
  (kv, enabled) => kv.setItem("linky.shareSuggestions", enabled ? "1" : "0"),
);
