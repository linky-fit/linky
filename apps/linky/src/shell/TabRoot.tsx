import { useAtom } from "@linky-fit/linkstr-react";
import type { I18nKey } from "@linky-fit/linky-core/i18n/index";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { contactsFilterOpenAtom } from "@linky-fit/linky-core/state/contacts/contactsList";
import {
  EmptyState,
  IconButton,
  Row,
  Screen,
  ScrollView,
  Stack,
  useMedia,
  useTourTarget,
} from "@linky-fit/ui";
import { memo, useMemo, type ReactNode } from "react";
import { ContactsList } from "../contacts/ContactsList";
import { NewGroupButton } from "../contacts/GroupConversations";
import { AppScreen } from "../navigation/AppScreen";
import { useNavigate } from "../navigation/navigate";
import type { Section, TabKind } from "../navigation/routes";
import { ProfileView } from "../profile/ProfileView";
import { ScanButton } from "../scan/ScanButton";
import { CollaborationHome } from "../collaboration/CollaborationHome";
import { WalletHome } from "../wallet/WalletHome";
import { SettingsHome } from "../settings/SettingsHome";

/** A scrolling body for a section that does not scroll itself. */
function Scrolling({ children }: { readonly children: ReactNode }) {
  return (
    <ScrollView
      flex={1}
      contentContainerStyle={{ flexGrow: 1 }}
      keyboardShouldPersistTaps="handled"
    >
      <Screen>{children}</Screen>
    </ScrollView>
  );
}

/** What a main section shows: in the list pane beside the detail on wide screens, as the tab on phones. */
export const SectionHome = memo(function SectionHome({
  kind,
  inPane = false,
}: {
  readonly kind: TabKind;
  readonly inPane?: boolean;
}) {
  switch (kind) {
    case "contacts":
      return <ContactsList inPane={inPane} />;
    case "profile":
      return (
        <Scrolling>
          <ProfileView />
        </Scrolling>
      );
    case "settings":
      return (
        <Scrolling>
          <SettingsHome inPane={inPane} />
        </Scrolling>
      );
    case "wallet":
      return (
        <Scrolling>
          <WalletHome />
        </Scrolling>
      );
    case "collaboration":
      return (
        <Scrolling>
          <CollaborationHome inPane={inPane} />
        </Scrolling>
      );
  }
});

/** Sections whose list moves into the pane beside the detail on wide screens. */
const SELECT_HINT = {
  contacts: { icon: "MessageCircle", title: "contactsSelectHint" },
  collaboration: { icon: "Handshake", title: "collaborationSelectHint" },
  settings: { icon: "Settings", title: "settingsSelectHint" },
} as const satisfies Partial<Record<Section, { icon: string; title: I18nKey }>>;

const hasListPane = (kind: TabKind): kind is keyof typeof SELECT_HINT =>
  kind in SELECT_HINT;

/** The action a tab root shows where a pushed screen has back: the contacts search, the profile's edit. */
function TabLeading({ kind }: { readonly kind: TabKind }) {
  const { t } = useTranslation();
  const { push } = useNavigate();
  const [filterOpen, setFilterOpen] = useAtom(contactsFilterOpenAtom);
  const profileEditTarget = useTourTarget("profile-edit");
  if (kind === "contacts")
    return (
      <IconButton
        icon="Search"
        size="sm"
        variant={filterOpen ? "secondary" : "ghost"}
        accessibilityLabel={t("contactsFilterToggle")}
        testID="contacts-search-toggle"
        onPress={() => setFilterOpen(!filterOpen)}
      />
    );
  if (kind === "profile")
    return (
      <IconButton
        icon="Pencil"
        size="sm"
        accessibilityLabel={t("edit")}
        testID="profile-edit-button"
        ref={profileEditTarget}
        onPress={() => push({ kind: "profileEdit" })}
      />
    );
  return null;
}

/** Every tab root scans on the right: the profile and the contacts read a contact's code, the others payments too. */
const scanEntryPointOf = (kind: TabKind) =>
  kind === "contacts" || kind === "profile" ? "contacts" : "send";

/** A tab's screen; on wide screens a section with a list pane shows what to pick instead. */
export function TabRoot({ kind }: { readonly kind: TabKind }) {
  const { t } = useTranslation();
  const { wide } = useMedia();
  const picks = wide && hasListPane(kind);
  const route = useMemo(() => ({ kind }), [kind]);
  return (
    <AppScreen
      route={route}
      fill
      leading={picks ? null : <TabLeading kind={kind} />}
      trailing={
        kind === "contacts" && !picks ? (
          <Row gap="$xs" alignItems="center">
            <NewGroupButton />
            <ScanButton entryPoint={scanEntryPointOf(kind)} />
          </Row>
        ) : (
          <ScanButton entryPoint={scanEntryPointOf(kind)} />
        )
      }
    >
      {picks ? (
        <Stack flex={1} justifyContent="center">
          <EmptyState
            icon={SELECT_HINT[kind].icon}
            title={t(SELECT_HINT[kind].title)}
          />
        </Stack>
      ) : (
        <SectionHome kind={kind} />
      )}
    </AppScreen>
  );
}
