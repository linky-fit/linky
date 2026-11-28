import { useRepositoryRows } from "@linky-fit/linksync/react";
import {
  RegistryContext,
  useAtomSuspense,
  useAtomValue,
} from "@linky-fit/linkstr-react";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { currentNpubAtom } from "@linky-fit/linky-core/state/session/session";
import { contactsRepositoryAtom } from "@linky-fit/linky-core/state/session/store";
import { Button, LoadingState, Screen, Text } from "@linky-fit/ui";
import { Suspense, useContext, useState } from "react";
import { signOut } from "../../src/signOut";

/** Placeholder proving the session until the contacts screens arrive. */
export default function Contacts() {
  const { t } = useTranslation();
  const registry = useContext(RegistryContext);
  const npub = useAtomValue(currentNpubAtom);
  const [signingOut, setSigningOut] = useState(false);
  return (
    <Screen flex={1} gap="$lg">
      <Text variant="heading">{t("contactsTitle")}</Text>
      <Text variant="caption" testID="session-npub">
        {npub}
      </Text>
      <Suspense fallback={<LoadingState label={t("loading")} />}>
        <ContactCount />
      </Suspense>
      <Button
        variant="secondary"
        loading={signingOut}
        onPress={() => {
          setSigningOut(true);
          void signOut(registry);
        }}
      >
        {t("logout")}
      </Button>
    </Screen>
  );
}

function ContactCount() {
  const contacts = useRepositoryRows(
    useAtomSuspense(contactsRepositoryAtom).value,
  );
  return <Text testID="session-contact-count">{`${contacts.length}`}</Text>;
}
