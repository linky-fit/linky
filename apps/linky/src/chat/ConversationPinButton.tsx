import type { Pubkey } from "@linky-fit/linkstr";
import { useConversationPinned } from "@linky-fit/linky-core/react/contacts/usePinnedConversations";
import { IconButton } from "@linky-fit/ui";
import { usePinAction } from "../contacts/conversationPin";

export function ConversationPinButton({ peers }: { peers: readonly Pubkey[] }) {
  const action = usePinAction(peers, useConversationPinned(peers));
  return action ? (
    <IconButton
      testID="conversation-pin"
      icon={action.icon}
      size="sm"
      variant="ghost"
      accessibilityLabel={action.label}
      onPress={action.onTrigger}
    />
  ) : null;
}
