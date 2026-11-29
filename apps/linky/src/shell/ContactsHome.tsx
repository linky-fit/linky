import { useRepositoryRows } from "@linky-fit/linksync/react";
import { useAtomSuspense, useAtomValue } from "@linky-fit/linkstr-react";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { currentNpubAtom } from "@linky-fit/linky-core/state/session/session";
import { contactsRepositoryAtom } from "@linky-fit/linky-core/state/session/store";
import { LoadingState, Stack, Text } from "@linky-fit/ui";
import { Suspense } from "react";
import { NotBuiltBody } from "../navigation/NotBuilt";
import { SignOutButton } from "../SignOutButton";

/** Placeholder proving the session until the contacts screens arrive. */
export function ContactsHome() {
  const { t } = useTranslation();
  const npub = useAtomValue(currentNpubAtom);
  return (
    <Stack gap="$lg">
      <Text variant="caption" testID="session-npub">
        {npub}
      </Text>
      <Suspense fallback={<LoadingState label={t("loading")} />}>
        <ContactCount />
      </Suspense>
      <SignOutButton />
      <NotBuiltBody destination={{ kind: "contacts" }} />
    </Stack>
  );
}

function ContactCount() {
  const contacts = useRepositoryRows(
    useAtomSuspense(contactsRepositoryAtom).value,
  );
  return <Text testID="session-contact-count">{`${contacts.length}`}</Text>;
}
