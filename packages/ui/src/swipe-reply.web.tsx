import { StyleSheet, View } from "react-native";
import type { SwipeReplyProps } from "./swipe-reply-props";

// Swipe-to-reply is disabled in the browser so text selection and scrolling stay unobstructed.
export function SwipeReply({ children }: SwipeReplyProps) {
  return children({
    renderBubble: (content) => (
      <View style={styles.bubbleFrame}>{content}</View>
    ),
  });
}

const styles = StyleSheet.create({
  bubbleFrame: {
    position: "relative",
    maxWidth: "100%",
  },
});
