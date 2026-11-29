import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { EmptyState, Stack, useMedia } from "@linky-fit/ui";
import { AppScreen } from "../navigation/AppScreen";
import { NotBuiltBody } from "../navigation/NotBuilt";
import type { I18nKey } from "@linky-fit/linky-core/i18n/index";
import type { Section, TabKind } from "../navigation/routes";
import { ContactsHome } from "./ContactsHome";

/** What a main section shows: in the list pane beside the detail on wide screens, as the tab on phones. */
export function SectionHome({ kind }: { readonly kind: TabKind }) {
  return kind === "contacts" ? (
    <ContactsHome />
  ) : (
    <NotBuiltBody destination={{ kind }} />
  );
}

/** Sections whose list moves into the pane beside the detail on wide screens. */
const SELECT_HINT = {
  contacts: { icon: "MessageCircle", title: "contactsSelectHint" },
  collaboration: { icon: "Handshake", title: "collaborationSelectHint" },
  settings: { icon: "Settings", title: "settingsSelectHint" },
} as const satisfies Partial<Record<Section, { icon: string; title: I18nKey }>>;

const hasListPane = (kind: TabKind): kind is keyof typeof SELECT_HINT =>
  kind in SELECT_HINT;

/** A tab's screen; on wide screens a section with a list pane shows what to pick instead. */
export function TabRoot({ kind }: { readonly kind: TabKind }) {
  const { t } = useTranslation();
  const { wide } = useMedia();
  return (
    <AppScreen destination={{ kind }}>
      {wide && hasListPane(kind) ? (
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
