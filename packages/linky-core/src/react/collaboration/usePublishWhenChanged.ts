import {
  isEmptyListingsDocument,
  ListingsDraftOutdated,
  type ListingsDraft,
  type ListingsPublishOptions,
  type RelayUrl,
} from "@linky-fit/linkstr";
import { Cause, Exit } from "effect";
import React from "react";
import { reportAppLog } from "../../inspector/appLog";
import type { KeyValuePort } from "../../platform/ports";
import { nowSeconds } from "../../utils/time";
import { listingsPublishFingerprint } from "../../lib/listings";
import { SYNC_WAIT_NOTICE_MS } from "../useLinksync";

/** Edits settle before the relays hear about them. */
const PUBLISH_DEBOUNCE_MS = 1_500;
/** A publish no relay accepted is tried again after this. */
const PUBLISH_RETRY_MS = 60_000;
/** An unchanged document is published again this often, in case a relay dropped it. */
const REFRESH_SECONDS = 7 * 24 * 60 * 60;
/** Stored while a publish is unsettled: a failed one may still have replaced some chunks, so no state matches it. */
const UNSETTLED = "unsettled";

interface PublishWhenChangedInput {
  readonly kv: KeyValuePort;
  readonly storageKey: string;
  /** Everything the draft is built from was read from the device. */
  readonly read: boolean;
  /** The network is there and nothing else holds publishing back. */
  readonly active: boolean;
  /** The draft was built from complete scopes; a published key cannot be taken back, so nothing is published before. */
  readonly complete: boolean;
  /** Whether the draft's rows are still the stored ones; asked before encoding and right before sending, since a draft follows a change only a read later. */
  readonly isCurrent: () => Promise<boolean>;
  /** A listing is for a group no known contact is in: the draft leaves it out, so while incomplete it counts as a change. */
  readonly groupWithoutMembers: boolean;
  /** Hears once of a changed draft still held back after `SYNC_WAIT_NOTICE_MS` because the scopes are not complete, offline too. */
  readonly onHeld: () => void;
  readonly draft: ListingsDraft;
  readonly relays: ReadonlyArray<RelayUrl>;
  readonly publish: (
    draft: ListingsDraft,
    options: ListingsPublishOptions,
  ) => Promise<Exit.Exit<unknown, unknown>>;
  /** Calls the listener whenever the app goes to the background, where the OS may suspend its timers; returns the unsubscribe. */
  readonly subscribeAppHidden: (listener: () => void) => () => void;
}

/**
 * Publishes `draft` whenever it or the write relays
 * differ from the last accepted publish, whose fingerprint is kept under
 * `storageKey`, and once a week even when nothing changed. A publish still
 * waiting or being encoded when the app goes to the background is sent at
 * once, since the OS may suspend the app before its timer fires.
 */
export const usePublishWhenChanged = ({
  kv,
  storageKey,
  read,
  active,
  complete,
  isCurrent,
  groupWithoutMembers,
  onHeld,
  draft,
  relays,
  publish,
  subscribeAppHidden,
}: PublishWhenChangedInput): void => {
  const inFlight = React.useRef(false);
  // Bumped when a publish settles superseded or was not sent, so the newest state is compared with what it left on the relays.
  const [settled, setSettled] = React.useState(0);
  const newestDraft = React.useRef<ListingsDraft | null>(draft);
  React.useEffect(() => {
    newestDraft.current = draft;
    return () => {
      newestDraft.current = null;
    };
  }, [draft]);
  const [held, setHeld] = React.useState(false);
  const hurryInFlight = React.useRef(() => {});
  React.useEffect(
    () => subscribeAppHidden(() => hurryInFlight.current()),
    [subscribeAppHidden],
  );

  React.useEffect(() => {
    if (!held) return;
    const notice = setTimeout(onHeld, SYNC_WAIT_NOTICE_MS);
    return () => clearTimeout(notice);
  }, [held, onHeld]);

  React.useEffect(() => {
    // Unread rows are empty, which must not look like a withdrawal.
    if (!read || inFlight.current) return;
    const fingerprint = listingsPublishFingerprint({
      draft,
      relays,
      refreshPeriod: Math.floor(nowSeconds() / REFRESH_SECONDS),
    });
    const published = kv.getItem(storageKey);
    if (!complete && groupWithoutMembers) {
      setHeld(true);
      return;
    }
    setHeld(false);
    if (published === fingerprint) return;
    // Nothing to share and nothing shared before: stay silent on the relays.
    if (
      published === null &&
      draft.document.proxyPaymentCurrencies === undefined &&
      isEmptyListingsDocument(draft.document) &&
      draft.audiences.length === 0
    ) {
      return;
    }
    if (!complete) {
      setHeld(true);
      return;
    }
    if (!active) return;
    let timeout: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;
    const attempt = async () => {
      timeout = null;
      inFlight.current = true;
      const hurry = new Promise<void>((resolve) => {
        hurryInFlight.current = resolve;
      });
      // Not `cancelled`: going to the background also ends `active`, and this send is for that moment.
      const isNewest = () => newestDraft.current === draft;
      if (!(await isCurrent()) || !isNewest()) {
        inFlight.current = false;
        setSettled((count) => count + 1);
        return;
      }
      kv.setItem(storageKey, UNSETTLED);
      const exit = await publish(draft, {
        hurry,
        confirm: isCurrent,
        isCurrent: isNewest,
      });
      inFlight.current = false;
      if (Exit.isSuccess(exit)) {
        kv.setItem(storageKey, fingerprint);
        reportAppLog({
          tag: "listings.published",
          summary: `Listings published to ${draft.recipients.length} contacts`,
          payload: {
            cash: draft.document.cash,
            listings: draft.document.listings.length,
            passedOn: draft.document.passedOn?.length ?? 0,
            trustedMints: draft.document.trustedMints?.length ?? 0,
            audiences: draft.audiences.length,
            recipients: draft.recipients.length,
          },
        });
      } else {
        reportAppLog({
          tag: "listings.publishFailed",
          summary: `Listings publish failed: ${Cause.pretty(exit.cause)}`,
          payload: { recipients: draft.recipients.length },
        });
      }
      const outdated =
        Exit.isFailure(exit) &&
        Cause.squash(exit.cause) instanceof ListingsDraftOutdated;
      if (cancelled || outdated) setSettled((count) => count + 1);
      else if (Exit.isFailure(exit)) {
        timeout = setTimeout(() => void attempt(), PUBLISH_RETRY_MS);
      }
    };
    timeout = setTimeout(() => void attempt(), PUBLISH_DEBOUNCE_MS);
    const unsubscribeHidden = subscribeAppHidden(() => {
      if (timeout === null) return;
      clearTimeout(timeout);
      void attempt();
      hurryInFlight.current();
    });
    return () => {
      cancelled = true;
      unsubscribeHidden();
      if (timeout !== null) clearTimeout(timeout);
    };
  }, [
    active,
    complete,
    isCurrent,
    draft,
    groupWithoutMembers,
    kv,
    publish,
    read,
    relays,
    settled,
    storageKey,
    subscribeAppHidden,
  ]);
};
