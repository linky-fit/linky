import type { TransactionId } from "@linky-fit/linksync";
import type { ContactWithChatState } from "../lib/contactChatState";
import type { ContactId } from "../lib/evoluIds";
import type { ProfileStatusCurrency } from "../lib/nostrStatus";
import type { WriteOutcome } from "../lib/storeWrite";
import type { JsonValue } from "./json";

export type PaymentStatus = "declined" | "error" | "ok";

export type PaymentMethod =
  | "cashu_chat"
  | "cashu_receive"
  | "cashu_restore"
  | "lightning_address"
  | "lightning_invoice"
  | "unknown";

export type PaymentPhase =
  | "complete"
  | "invoice_fetch"
  | "melt"
  | "publish"
  | "receive"
  | "restore"
  | "swap"
  | "unknown";

export interface LocalPaymentEvent {
  amount: number | null;
  contactId: string | null;
  createdAtSec: number;
  direction: "in" | "out";
  error: string | null;
  fee: number | null;
  id: string;
  method?: PaymentMethod | null;
  mint: string | null;
  phase?: PaymentPhase | null;
  status: PaymentStatus;
  unit: string | null;
}

export interface LoggedPaymentEventParams {
  amount?: number | null;
  contactId?: ContactId | string | null;
  details?: JsonValue | null;
  direction: "in" | "out";
  error?: string | null;
  fee?: number | null;
  method?: PaymentMethod | null;
  mint?: string | null;
  note?: string | null;
  phase?: PaymentPhase | null;
  status: "ok";
  transactionId: TransactionId;
  unit?: string | null;
}

export interface LocalNostrMessage {
  clientId?: string;
  contactId: string;
  content: string;
  createdAt?: string;
  createdAtSec: number;
  deletedAtSec?: number | null;
  direction: "in" | "out";
  editedAtSec?: number | null;
  editedFromId?: string | null;
  id: string;
  isEdited?: boolean;
  localOnly?: boolean;
  originalContent?: string | null;
  pubkey: string;
  replyToContent?: string | null;
  replyToId?: string | null;
  rootMessageId?: string | null;
  rumorId: string | null;
  status?: "sent" | "pending";
  wrapId: string;
}

export interface LocalNostrReaction {
  clientId?: string;
  createdAtSec: number;
  emoji: string;
  id: string;
  messageId: string;
  reactorPubkey: string;
  status?: "sent" | "pending";
  wrapId: string;
}

export type OptionalBooleanTextNumber =
  | boolean
  | string
  | number
  | null
  | undefined;
export type ContactIdLike = ContactId | string | null | undefined;
export type PaymentLogData = Record<string, JsonValue>;

type ContactDisplayValue<T> = T extends string
  ? string
  : T extends number
    ? number
    : T;

export type ContactRowLike = {
  [K in keyof ContactWithChatState]?: ContactDisplayValue<
    ContactWithChatState[K]
  > | null;
} & { isUnknownContact?: boolean };

export interface ProxyPaymentPayerContact {
  contact: ContactRowLike;
  currencies: ProfileStatusCurrency[];
  pictureUrl: string | null;
}

export type ContactIdentityRowLike = Pick<ContactRowLike, "id" | "npub"> & {
  unknownPubkeyHex?: string | null;
};

export type ContactNameRowLike = Pick<
  ContactRowLike,
  "archivedAtSec" | "createdAt" | "id" | "isUnknownContact" | "name"
>;

export type ContactPayRowLike = Pick<
  ContactRowLike,
  "id" | "lnAddress" | "name"
>;

export interface RouteWithOptionalId {
  id?: ContactIdLike;
  kind: string;
  offerId?: string;
}

export interface LocalMintInfoRow {
  feesJson?: string | null | undefined;
  firstSeenAtSec?: number | null | undefined;
  id: string;
  infoJson?: string | null | undefined;
  isDeleted?: OptionalBooleanTextNumber;
  lastCheckedAtSec?: number | null | undefined;
  lastSeenAtSec?: number | null | undefined;
  supportsMpp?: OptionalBooleanTextNumber;
  url: string;
}

export type ContactsGuideKey =
  | "add_contact"
  | "topup"
  | "pay"
  | "message"
  | "backup_keys"
  | "linky_name"
  | "groups"
  | "proxy_payment"
  | "listings"
  | "beacon"
  | "support";

export type ContactNewStep = "search" | "details";

export interface ContactFormState {
  groups: string[];
  lnAddress: string;
  name: string;
  npub: string;
}

export type NewLocalNostrMessage = Omit<LocalNostrMessage, "id" | "status"> & {
  status?: "sent" | "pending";
};

export interface AppendedRow {
  readonly id: string;
  readonly written: Promise<WriteOutcome>;
}

export type AppendLocalNostrMessage = (
  message: NewLocalNostrMessage,
) => AppendedRow;

export type UpdateLocalNostrMessage = (
  id: string,
  updates: Partial<
    Omit<
      LocalNostrMessage,
      "id" | "contactId" | "createdAt" | "deletedAtSec" | "direction"
    >
  >,
) => Promise<WriteOutcome>;

export type NewLocalNostrReaction = Omit<
  LocalNostrReaction,
  "id" | "status"
> & {
  status?: "sent" | "pending";
};

export type AppendLocalNostrReaction = (
  reaction: NewLocalNostrReaction,
) => AppendedRow;

export type UpdateLocalNostrReaction = (
  id: string,
  updates: Partial<Omit<LocalNostrReaction, "id" | "createdAtSec">>,
) => Promise<WriteOutcome>;

export interface ChatReactionChip {
  count: number;
  emoji: string;
  reactedByMe: boolean;
}
