import { useAtomValue } from "@linky-fit/linkstr-react";
import {
  useBlockEditedContact,
  useDeleteContact,
} from "@linky-fit/linky-core/react/contacts/useContactActions";
import {
  useContactEditor,
  useContactEditorParams,
  useContactEditorWatchers,
} from "@linky-fit/linky-core/react/contacts/useContactEditor";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { contactGroupsAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import {
  Button,
  Form,
  IconButton,
  LoadingState,
  SubmitButton,
} from "@linky-fit/ui";
import { Redirect } from "expo-router";
import { AppScreen } from "../navigation/AppScreen";
import { useRoute } from "../navigation/navigate";
import { routePath, type RouteOf } from "../navigation/routes";
import { ContactFields } from "./ContactFields";
import { useContactConversation } from "./useContactConversation";
import { useContactsNavigate } from "./useContactsNavigate";
import { useRouteContact, type SavedContact } from "./useRouteContact";

/** Editing a saved contact, with deleting and blocking it. */
export function ContactEditScreen() {
  const { t } = useTranslation();
  const route = useRoute("contactEdit");
  const contact = useRouteContact("contactEdit");
  if (route === null || contact._tag === "NotFound")
    return <Redirect href={routePath({ kind: "contacts" })} />;
  if (contact._tag === "Loading")
    return (
      <AppScreen route={route}>
        <LoadingState label={t("loading")} />
      </AppScreen>
    );
  return <ContactEditor route={route} contact={contact.value} />;
}

function ContactEditor({
  route,
  contact,
}: {
  readonly route: RouteOf<"contactEdit">;
  readonly contact: SavedContact;
}) {
  const { t } = useTranslation();
  const navigate = useContactsNavigate(route);
  const up = useContactConversation()(contact) ?? undefined;
  const params = useContactEditorParams({
    screen: "contactEdit",
    selectedContactId: contact.id,
    navigate,
  });
  useContactEditorWatchers(params);
  const editor = useContactEditor(params);
  const { form, editingId } = editor;
  const { groupNames } = useAtomValue(contactGroupsAtom);
  const blockContact = useBlockEditedContact(editingId, navigate);
  const deleteContact = useDeleteContact(navigate);
  const publicName = editor.selectedContactPublicProfile.name;
  const publicLnAddress = editor.selectedContactPublicProfile.lnAddress;
  const showPublicName = Boolean(
    publicName && form.name.trim() && form.name.trim() !== publicName,
  );
  const showPublicLnAddress = Boolean(
    publicLnAddress &&
    form.lnAddress.trim() &&
    form.lnAddress.trim().toLowerCase() !== publicLnAddress.toLowerCase(),
  );
  const restoreButton = (field: "name" | "lnAddress") => (
    <IconButton
      icon="RefreshCcw"
      size="sm"
      fullTouchTarget
      accessibilityLabel={t("restore")}
      onPress={() => editor.resetEditedContactFieldFromNostr(field)}
    />
  );
  return (
    <Form flex={1} gap="$none" onSubmit={() => void editor.handleSaveContact()}>
      <AppScreen
        route={route}
        up={up}
        trailing={
          <IconButton
            icon="Trash2"
            size="sm"
            variant="ghost"
            accessibilityLabel={t("deleteContact")}
            testID="contact-delete"
            onPress={() => void deleteContact(contact.id)}
          />
        }
        footer={
          <>
            {editor.contactEditsSavable ? (
              <SubmitButton
                icon="Save"
                loading={editor.isSavingContact}
                testID="contact-save"
              >
                {t("saveChanges")}
              </SubmitButton>
            ) : null}
            {blockContact ? (
              <Button
                variant="secondary"
                icon="Ban"
                onPress={blockContact}
                testID="contact-block"
              >
                {t("blockContact")}
              </Button>
            ) : null}
          </>
        }
      >
        <ContactFields
          form={form}
          groupNames={groupNames}
          includeNpub
          lightningPublicValue={showPublicLnAddress ? publicLnAddress : ""}
          nameAction={
            form.npub.trim() && form.name.trim() ? restoreButton("name") : null
          }
          namePlaceholder={publicName || t("namePlaceholder")}
          namePublicValue={showPublicName ? publicName : ""}
          lightningAction={
            form.npub.trim() && form.lnAddress.trim()
              ? restoreButton("lnAddress")
              : null
          }
          lightningPlaceholder={
            publicLnAddress || t("lightningAddressPlaceholder")
          }
          setForm={editor.setForm}
        />
      </AppScreen>
    </Form>
  );
}
