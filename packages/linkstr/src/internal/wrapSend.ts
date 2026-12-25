import { Effect } from "effect";
import type { WrapDelivery } from "../domain/delivery";
import { WrapNotDelivered } from "../domain/errors";
import type { NoRelayReachable, RecipientNotReached } from "../domain/errors";
import { RumorId } from "../domain/primitives";
import type {
  ClientId,
  NostrSecretKey,
  Pubkey,
  RelayUrl,
  UnixSeconds,
  WrapId,
} from "../domain/primitives";
import { Inspector } from "../inspector/Inspector";
import type { InspectorService } from "../inspector/Inspector";
import { LinkstrIdentity } from "../services/LinkstrIdentity";
import { NostrTransport } from "../services/NostrTransport";
import { RelayPolicy } from "../services/RelayPolicy";
import type { Rumor } from "./nostrEvent";
import { freshClientId, inspectOperation } from "./operations";
import type { OperationReceiptSummary } from "./operations";
import { fetchPeerPreferences } from "../relayLists/peer";
import { nowSeconds } from "./time";
import { deliverRumorToPeer, deliverRumorToRecipient } from "./wrapDelivery";
import type {
  DeliveredCopies,
  GiftWrapDeliveryContext,
  WrapDeliveryOrder,
} from "./wrapDelivery";

export interface WrapSendContext extends GiftWrapDeliveryContext {
  readonly inspector: InspectorService;
}

/** Everything a wrap-sending vertical needs from the environment. */
export const makeWrapSendContext: Effect.Effect<
  WrapSendContext,
  never,
  LinkstrIdentity | NostrTransport | RelayPolicy
> = Effect.all({
  identity: LinkstrIdentity,
  transport: NostrTransport,
  relayPolicy: RelayPolicy,
  inspector: Inspector.orNoop,
});

export interface PeerDraft {
  readonly to: Pubkey;
  /** Generated when omitted. */
  readonly clientId?: ClientId | undefined;
  /** Now when omitted. */
  readonly sentAt?: UnixSeconds | undefined;
  /** Discovery hints when NIP-17 routing is enabled. */
  readonly recipientRelays?: ReadonlyArray<RelayUrl> | undefined;
}

export type RumorEncoder<Draft> = (
  draft: Draft,
  author: Pubkey,
  sentAt: UnixSeconds,
  clientId: ClientId,
) => Rumor;

/** What every two-copy send produces; verticals shape their receipt from it. */
export interface PeerSendOutcome {
  readonly rumorId: RumorId;
  readonly clientId: ClientId;
  readonly sentAt: UnixSeconds;
  readonly selfCopy: WrapDelivery;
  readonly recipientCopy: WrapDelivery;
}

interface PeerSent {
  readonly outcome: PeerSendOutcome;
  readonly rumor: Rumor;
}

export interface PeerSendOptions<Receipt> {
  /**
   * Called once, as soon as a relay accepted the recipient copy, with a receipt
   * of what was known then; the send itself ends when every relay answered.
   */
  readonly onAccepted?: ((receipt: Receipt) => void) | undefined;
}

export interface PushedSendOptions<Receipt> extends PeerSendOptions<Receipt> {
  /** False for a message the recipient was already notified about. */
  readonly pushMark?: boolean;
}

export interface PeerSendSpec<Draft, Receipt> extends PeerSendOptions<Receipt> {
  readonly encode: RumorEncoder<Draft>;
  readonly receipt: (outcome: PeerSendOutcome, rumor: Rumor) => Receipt;
  readonly pushMarkRecipientCopy?: boolean;
  readonly order?: WrapDeliveryOrder;
  readonly inbox?: ReturnType<typeof recipientInbox> | undefined;
}

export const recipientInbox = (
  context: WrapSendContext,
  peer: Pubkey,
  {
    fallback = [],
    hints = fallback,
  }: {
    readonly fallback?: readonly RelayUrl[] | undefined;
    readonly hints?: readonly RelayUrl[] | undefined;
  } = {},
) =>
  peer === context.identity.pubkey && context.relayPolicy.dmRelays
    ? Effect.succeed(context.relayPolicy.dmRelays)
    : fetchPeerPreferences(context, peer, hints).pipe(
        Effect.map(({ dmRelays }) => (dmRelays.length ? dmRelays : fallback)),
      );

/**
 * NIP-17 send to a peer, the skeleton every wrap vertical shares: fill in the
 * client id and timestamp, encode, deliver self and recipient copies, report
 * the outcome to the inspector under `name`, shape the receipt.
 */
export const sendToPeer = <Draft extends PeerDraft, Receipt>(
  context: WrapSendContext,
  name: string,
  draft: Draft,
  spec: PeerSendSpec<Draft, Receipt>,
): Effect.Effect<Receipt, RecipientNotReached | NoRelayReachable> =>
  Effect.gen(function* () {
    const clientId = draft.clientId ?? (yield* freshClientId);
    const sentAt = draft.sentAt ?? (yield* nowSeconds);
    const rumor = spec.encode(draft, context.identity.pubkey, sentAt, clientId);
    const outcomeOf = (copies: DeliveredCopies): PeerSendOutcome => ({
      rumorId: RumorId.make(rumor.id),
      clientId,
      sentAt,
      ...copies,
    });
    const { onAccepted } = spec;
    const copies = yield* deliverRumorToPeer(context, {
      rumor,
      peer: draft.to,
      clientId,
      sentAt,
      pushMarkRecipientCopy: spec.pushMarkRecipientCopy ?? false,
      order: spec.order ?? "parallel",
      recipientRelays: context.relayPolicy.dmRelays
        ? yield* (
            spec.inbox ??
            recipientInbox(context, draft.to, { hints: draft.recipientRelays })
          ).pipe(Effect.catch(() => Effect.succeed([])))
        : draft.recipientRelays,
      onAccepted:
        onAccepted &&
        ((copies) => onAccepted(spec.receipt(outcomeOf(copies), rumor))),
    });
    const sent: PeerSent = { outcome: outcomeOf(copies), rumor };
    return sent;
  }).pipe(
    inspectOperation(
      context.inspector,
      name,
      draft,
      (sent: PeerSent) => sent.outcome,
    ),
    Effect.map(({ outcome, rumor }) => spec.receipt(outcome, rumor)),
  );

/** Single-copy sibling of `PeerSendOutcome`: nothing is echoed to self. */
export interface RecipientSendOutcome {
  readonly rumorId: RumorId;
  readonly clientId: ClientId;
  readonly sentAt: UnixSeconds;
  readonly recipientCopy: WrapDelivery;
}

export interface RecipientSendSpec<Receipt> {
  readonly rumor: Rumor;
  readonly recipient: Pubkey;
  readonly clientId: ClientId;
  readonly sentAt: UnixSeconds;
  readonly pushMark?: boolean;
  readonly onAccepted?: ((id: WrapId) => void) | undefined;
  readonly fallbackRelays?: readonly RelayUrl[] | undefined;
  /** Ephemeral author; defaults to the configured identity. */
  readonly senderSecretKey?: NostrSecretKey;
  readonly receipt: (outcome: RecipientSendOutcome) => Receipt;
}

const summarizeRecipientSend = (
  outcome: RecipientSendOutcome,
): OperationReceiptSummary => ({ ...outcome, selfCopy: null });

/**
 * Recipient-only send for rumors that must not sync to the sender's other
 * devices; fails unless a relay accepted the copy.
 */
export const sendToRecipient = <Receipt>(
  context: WrapSendContext,
  name: string,
  params: unknown,
  spec: RecipientSendSpec<Receipt>,
): Effect.Effect<Receipt, WrapNotDelivered> =>
  Effect.gen(function* () {
    const recipientCopy = yield* deliverRumorToRecipient(context, {
      rumor: spec.rumor,
      recipient: spec.recipient,
      relays: context.relayPolicy.dmRelays
        ? yield* recipientInbox(context, spec.recipient, {
            fallback: spec.fallbackRelays,
          }).pipe(Effect.catch(() => Effect.succeed([])))
        : context.relayPolicy.writeRelays,
      onAccepted: spec.onAccepted,
      pushMark: spec.pushMark ?? false,
      senderSecretKey: spec.senderSecretKey ?? context.identity.secretKey,
    });
    const outcome: RecipientSendOutcome = {
      rumorId: RumorId.make(spec.rumor.id),
      clientId: spec.clientId,
      sentAt: spec.sentAt,
      recipientCopy,
    };
    if (!recipientCopy.accepted) {
      return yield* new WrapNotDelivered(outcome);
    }
    return outcome;
  }).pipe(
    inspectOperation(context.inspector, name, params, summarizeRecipientSend),
    Effect.map(spec.receipt),
  );
