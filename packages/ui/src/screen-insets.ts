import { useSafeAreaInsets } from "react-native-safe-area-context";

export const useScreenInsets = (): { top: number; bottom: number } => {
  const { top, bottom } = useSafeAreaInsets();
  return { top, bottom };
};
