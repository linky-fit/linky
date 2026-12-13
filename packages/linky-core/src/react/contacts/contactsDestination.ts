import type { ContactId } from "@linky-fit/linksync";

export type ContactsDestination =
  | { readonly kind: "contacts" }
  | { readonly kind: "contactNew" }
  | { readonly kind: "profile" }
  | { readonly kind: "contact"; readonly id: ContactId }
  | { readonly kind: "contactPay"; readonly id: ContactId }
  | { readonly kind: "chat"; readonly id: string };

export type ContactsNavigate = (destination: ContactsDestination) => void;
