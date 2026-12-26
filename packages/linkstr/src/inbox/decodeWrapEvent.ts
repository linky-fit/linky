import { Effect, Result } from "effect";
import { APP_MESSAGE_KIND, decodeAppMessageRumor } from "../appMessages/codec";
import { BANK_OFFER_KIND, decodeBankOfferRumor } from "../bankOffers/codec";
import {
  CHAT_IMAGE_KIND,
  CHAT_TEXT_KIND,
  decodeChatDeletionRumor,
  decodeChatRumor,
  isChatDeletionRumor,
} from "../chat/codec";
import { Pubkey, type NostrSecretKey } from "../domain/primitives";
import type { SealKey } from "../internal/giftWrap";
import { secp256k1PublicKey } from "../internal/secp256k1";
import type { Rumor, SignedWrapEvent } from "../internal/nostrEvent";
import {
  decodePaymentNoticeRumor,
  PAYMENT_NOTICE_KIND,
} from "../paymentNotices/codec";
import {
  decodeReactionRumor,
  REACTION_KIND,
  RETRACTION_KIND,
} from "../reactions/codec";
import {
  decodeSeenReceiptRumor,
  SEEN_RECEIPT_KIND,
} from "../seenReceipts/codec";
import type {
  LinkstrIdentityService,
  SigningIdentity,
} from "../services/LinkstrIdentity";
import { authenticateWrapEffect } from "./authenticateWrap";
import { WrapDropped } from "./events";
import type { WrapInboxEvent } from "./WrapInbox";

export type DecodedWrapEvent =
  | {
      readonly event: WrapDropped;
      readonly rumorKind: null;
      readonly wrap: null;
    }
  | {
      readonly event: WrapInboxEvent;
      readonly rumorKind: number;
      readonly wrap: SignedWrapEvent;
    };

const routeRumor = (
  wrap: SignedWrapEvent,
  rumor: Rumor,
  identity: SigningIdentity,
): WrapInboxEvent => {
  switch (rumor.kind) {
    case CHAT_TEXT_KIND:
    case CHAT_IMAGE_KIND:
      return Result.match(decodeChatRumor(rumor, identity, wrap.pubkey), {
        onFailure: (reason) => new WrapDropped({ wrapId: wrap.id, reason }),
        onSuccess: (event) => event,
      });
    case REACTION_KIND:
    case RETRACTION_KIND:
      if (isChatDeletionRumor(rumor)) {
        return Result.match(decodeChatDeletionRumor(rumor, identity.pubkey), {
          onFailure: (reason) => new WrapDropped({ wrapId: wrap.id, reason }),
          onSuccess: (event) => event,
        });
      }
      return Result.match(decodeReactionRumor(rumor, identity.pubkey), {
        onFailure: (reason) => new WrapDropped({ wrapId: wrap.id, reason }),
        onSuccess: (event) => event,
      });
    case PAYMENT_NOTICE_KIND:
      return Result.match(decodePaymentNoticeRumor(rumor, identity), {
        onFailure: (reason) => new WrapDropped({ wrapId: wrap.id, reason }),
        onSuccess: (event) => event,
      });
    case SEEN_RECEIPT_KIND:
      return Result.match(decodeSeenReceiptRumor(rumor, identity.pubkey), {
        onFailure: (reason) => new WrapDropped({ wrapId: wrap.id, reason }),
        onSuccess: (event) => event,
      });
    case APP_MESSAGE_KIND:
      return Result.match(decodeAppMessageRumor(rumor, identity), {
        onFailure: (reason) => new WrapDropped({ wrapId: wrap.id, reason }),
        onSuccess: (event) => event,
      });
    case BANK_OFFER_KIND:
      return Result.match(decodeBankOfferRumor(rumor, identity.pubkey), {
        onFailure: (reason) => new WrapDropped({ wrapId: wrap.id, reason }),
        onSuccess: (event) => event,
      });
    default:
      return new WrapDropped({ wrapId: wrap.id, reason: "unsupported-kind" });
  }
};

export const decodeWrapEventEffect = (
  raw: unknown,
  identity: SigningIdentity,
  sealKey?: SealKey,
): Effect.Effect<DecodedWrapEvent> =>
  Effect.map(
    authenticateWrapEffect(raw, identity, sealKey),
    (result): DecodedWrapEvent =>
      Result.match(result, {
        onFailure: (event) => ({ event, rumorKind: null, wrap: null }),
        onSuccess: ({ rumor, wrap }) => ({
          event: routeRumor(wrap, rumor, identity),
          rumorKind: rumor.kind,
          wrap,
        }),
      }),
  );

export const decodeWrapEvent = (
  input: unknown,
  identity: LinkstrIdentityService,
) => Effect.runSync(decodeWrapEventEffect(input, identity));

/** Authenticates and routes one raw wrap without relays, as `fetchWrapEvent` would for it; for code that got the wrap itself, such as a notification extension. */
export const decodeWrapForIdentity = (
  raw: unknown,
  secretKey: NostrSecretKey,
): WrapInboxEvent =>
  decodeWrapEvent(raw, {
    pubkey: Pubkey.make(secp256k1PublicKey(secretKey)),
    secretKey,
  }).event;
