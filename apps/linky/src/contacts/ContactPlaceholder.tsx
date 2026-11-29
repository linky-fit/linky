import type { ContactId } from "@linky-fit/linksync";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  contactsAtom,
  contactsLoadedAtom,
} from "@linky-fit/linky-core/state/contacts/readModel";
import { ListRow } from "@linky-fit/ui";
import { NotBuilt } from "../navigation/NotBuilt";
import { useNavigate, useRouteItem } from "../navigation/navigate";

const idOf = (contact: { readonly id: ContactId }): string => contact.id;

/** Until the conversation and pay screens arrive: the placeholder, with the saved contact's screen one tap away as in their top bars. */
export function ContactPlaceholder({
  kind,
}: {
  readonly kind: "chat" | "contactPay";
}) {
  const { t } = useTranslation();
  const { push } = useNavigate();
  const contacts = useAtomValue(contactsAtom);
  const loaded = useAtomValue(contactsLoadedAtom);
  const contact = useRouteItem(kind, "id", loaded ? contacts : null, idOf);
  return (
    <NotBuilt kind={kind}>
      {contact._tag === "Found" ? (
        <ListRow
          icon="User"
          title={contact.value.name ?? t("contact")}
          testID="open-contact"
          onPress={() => push({ kind: "contact", id: contact.value.id })}
        />
      ) : null}
    </NotBuilt>
  );
}
