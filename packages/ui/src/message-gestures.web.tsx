import { View } from "tamagui";
import type { MessageGesturesProps } from "./message-gestures-props";

// Swipe-to-reply is disabled in the browser so text selection and scrolling stay unobstructed.
export function MessageGestures({
  onLongPress,
  children,
}: MessageGesturesProps) {
  return children({
    renderBubble: (content) => (
      <View position="relative" maxWidth="100%" onLongPress={onLongPress}>
        {content}
      </View>
    ),
  });
}
