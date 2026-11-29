import type { ContactId } from "@linky-fit/linksync";

/** Where a contacts action leaves the user; each app maps it onto its own navigation. */
export type ContactsDestination =
  | { readonly kind: "contacts" }
  | { readonly kind: "contactNew" }
  | { readonly kind: "profile" }
  | { readonly kind: "contact"; readonly id: ContactId }
  | { readonly kind: "contactPay"; readonly id: ContactId }
  /** A contact's id, or an unknown sender's `unknown:<pubkey>`. */
  | { readonly kind: "chat"; readonly id: string };

export type ContactsNavigate = (destination: ContactsDestination) => void;
