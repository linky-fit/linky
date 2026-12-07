import { useSafeAreaInsets } from "react-native-safe-area-context";

/** The status bar and home indicator heights, for an overlay that places its own content. */
export const useScreenInsets = (): { top: number; bottom: number } => {
  const { top, bottom } = useSafeAreaInsets();
  return { top, bottom };
};
