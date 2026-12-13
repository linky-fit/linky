import { useMessageLift, type VirtualListHandle } from "@linky-fit/ui";
import { useCallback, useRef } from "react";
import type { ChatMessageMenuHandle } from "./ChatMessageMenuHost";

export function useConversationPanel() {
  const list = useRef<VirtualListHandle>(null);
  const menu = useRef<ChatMessageMenuHandle>(null);
  const lift = useMessageLift();
  const onSent = useCallback(
    () => list.current?.scrollToStart({ animated: false }),
    [],
  );
  return { list, menu, lift, onSent };
}
