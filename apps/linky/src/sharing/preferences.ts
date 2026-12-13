import { kvSeededAtom } from "@linky-fit/linky-core/state/platform";
import { Platform } from "react-native";

export const shareSuggestionsAtom = kvSeededAtom(
  (kv) => {
    const saved = kv.getItem("linky.shareSuggestions");
    return saved === null ? Platform.OS === "ios" : saved === "1";
  },
  (kv, enabled) => kv.setItem("linky.shareSuggestions", enabled ? "1" : "0"),
);
