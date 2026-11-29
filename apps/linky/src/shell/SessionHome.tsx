import { useAtomValue } from "@linky-fit/linkstr-react";
import { currentNpubAtom } from "@linky-fit/linky-core/state/session/session";
import { Stack, Text } from "@linky-fit/ui";
import { NotBuiltBody } from "../navigation/NotBuilt";
import { SignOutButton } from "../SignOutButton";

/** Placeholder proving the session and offering log out until the settings screens arrive. */
export function SessionHome() {
  const npub = useAtomValue(currentNpubAtom);
  return (
    <Stack gap="$lg">
      <Text variant="caption" testID="session-npub">
        {npub}
      </Text>
      <SignOutButton />
      <NotBuiltBody route={{ kind: "settings" }} />
    </Stack>
  );
}
