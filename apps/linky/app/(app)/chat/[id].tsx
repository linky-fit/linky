import { swipeReplySystemEdge } from "@linky-fit/ui";
import { Stack } from "expo-router";
import { ChatScreen } from "../../../src/chat/ChatScreen";

// iOS 26 takes a right swipe anywhere as back, which would cancel a message's swipe reply.
const BACK_FROM_THE_EDGE = { end: swipeReplySystemEdge };

export default function ChatRoute() {
  return (
    <>
      <Stack.Screen options={{ gestureResponseDistance: BACK_FROM_THE_EDGE }} />
      <ChatScreen />
    </>
  );
}
