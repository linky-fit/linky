import { View } from "tamagui";
import type { MessageGesturesProps } from "./styles";

// Swipe-to-reply is disabled in the browser so text selection and scrolling stay unobstructed.
export const MessageGestures = ({
  onLongPress,
  children,
}: MessageGesturesProps) =>
  children({
    renderBubble: (content) => (
      <View position="relative" maxWidth="100%" onLongPress={onLongPress}>
        {content}
      </View>
    ),
  });
