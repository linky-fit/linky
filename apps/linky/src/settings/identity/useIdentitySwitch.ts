import type { SignerApp } from "../../platform/nip55Port";
import {
  identityChangeAbandoned,
  stopBeaconBeforeIdentityChange,
} from "../../beacon/identityChange";
import {
  decodeNsec,
  identityFromNsec,
  derivePubkey,
  encodeNpub,
  ProfileMetadata,
} from "@linky-fit/linkstr";
import {
  useAtom,
  useAtomValue,
  useLinkstrCommands,
} from "@linky-fit/linkstr-react";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import {
  checkIdentityForSwitch,
  profileForIdentitySwitch,
} from "@linky-fit/linky-core/lib/keySwitchProfile";
import {
  loadCachedProfile,
  saveCachedProfile,
} from "@linky-fit/linky-core/lib/profileCache";
import { runWrite } from "@linky-fit/linky-core/lib/storeWrite";
import { SecretsNotSaved } from "@linky-fit/linky-core/platform/identitySecrets";
import { useMessagesCommands } from "@linky-fit/linky-core/react/messages/useMessagesCommands";
import { usePushToast } from "@linky-fit/linky-core/react/shell";
import { useIdentityRepository } from "@linky-fit/linky-core/react/useLinksync";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { myProfileMetadataAtom } from "@linky-fit/linky-core/state/contacts/profiles";
import {
  nostrRelayUrlsAtom,
  recommendedRelaysAtom,
} from "@linky-fit/linky-core/state/messages/relays";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import {
  nostrIdentitySourceAtom,
  pendingIdentitySwitchAtom,
  type IdentityProfileSource,
  type IdentitySwitchTarget,
} from "@linky-fit/linky-core/state/session/identity";
import {
  currentNpubAtom,
  externalSignerAtom,
  sessionAtom,
  sessionSecrets,
} from "@linky-fit/linky-core/state/session/session";
import {
  NOSTR_ATTACHED_NSEC_STORAGE_KEY,
  NOSTR_NSEC_STORAGE_KEY,
} from "@linky-fit/linky-core/utils/constants";
import {
  LocalizedError,
  localizedErrorKey,
} from "@linky-fit/linky-core/utils/localizedError";
import { makeNostrRelays } from "@linky-fit/linky-core/utils/nostrRelays";
import { fetchOwnedLightningAddress } from "@linky-fit/linky-core/utils/npubCashOwnedAddress";
import { deriveNostrKeysFromSlip39 } from "@linky-fit/linky-core/utils/slip39Nostr";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
import { useCallback, useEffect, useRef, useState } from "react";
import { readClipboardText } from "../../contacts/clipboard";
import { identitySwitchPause } from "../../e2e/identitySwitchPause";
import {
  FORGET_CACHED_LINK_STORAGE_KEY,
  forgetCachedLinkAtNextStart,
  forgetInboundLinks,
  keepCachedLinkAtNextStart,
} from "../../links/forgetInboundLinks";
import { deviceSecretStore } from "../../platform/secretStore";
import { forgetPushRegistration } from "../../push/forgetPushRegistration";
import { connectSigner, saveSigner } from "../../platform/nip55";
import { publishCandidateProfile } from "./publishCandidateProfile";
import {
  switchStoredIdentity,
  type SyncedIdentityWrite,
} from "./storedIdentitySwitch";

interface Identity {
  readonly nsec: string;
  readonly npub: string;
}

const identityOf = (nsec: string | null): Identity | null => {
  const raw = (nsec ?? "").trim();
  const secretKey = raw ? decodeNsec(raw) : null;
  return secretKey === null
    ? null
    : { nsec: raw, npub: encodeNpub(derivePubkey(secretKey)) };
};

/**
 * The identity switches the Nostr identity screen offers: to a pasted custom
 * identity, back to the derived one, to the attached one, and removing the
 * attached one. A switch records the new npub for the next start
 * (`forgetCachedLinkAtNextStart`), publishes the chosen profile under the new
 * key through a runtime of its own, stores the identity and mirrors it to the
 * user's other devices (`switchStoredIdentity`), notes the change in each
 * conversation, forgets the links waiting for the old identity and restarts
 * into it. The app's runtime keeps the current identity until that restart.
 */
export const useIdentitySwitch = () => {
  const { t, lang } = useTranslation();
  const pushToast = usePushToast();
  const { kv, config, lifecycle } = useAtomValue(platformAtom);
  const secrets = sessionSecrets(useAtomValue(sessionAtom));
  const currentNsec = (secrets?.nsec ?? "").trim();
  const seed = (secrets?.slip39Seed ?? "").trim();
  const currentNpub = useAtomValue(currentNpubAtom);
  const signer = useAtomValue(externalSignerAtom);
  const source = useAtomValue(nostrIdentitySourceAtom);
  const [pending, setPending] = useAtom(pendingIdentitySwitchAtom);
  const myProfileMetadata = useAtomValue(myProfileMetadataAtom);
  const relayUrls = useAtomValue(nostrRelayUrlsAtom);
  const recommended = useAtomValue(recommendedRelaysAtom);
  const { fetchProfile } = useLinkstrCommands();
  const identityRepository = useIdentityRepository();
  const messagesCommands = useMessagesCommands();
  const [derived, setDerived] = useState<Identity | null>(null);
  const [attached, setAttached] = useState<Identity | null>(null);
  const [busy, setBusy] = useState(false);
  const cancelCheck = useRef<(() => void) | null>(null);

  useEffect(() => {
    let cancelled = false;
    void deriveNostrKeysFromSlip39(seed).then((keys) => {
      if (!cancelled) setDerived(keys ? identityOf(keys.nsec) : null);
    });
    void deviceSecretStore
      .read(NOSTR_ATTACHED_NSEC_STORAGE_KEY)
      .then((nsec) => {
        if (!cancelled) setAttached(identityOf(nsec));
      });
    return () => {
      cancelled = true;
    };
  }, [seed]);

  /** Publishes the profile under the new key, on the user's relays and those every device knows. */
  const publishProfileForNewKey = useCallback(
    async (next: Identity, metadata: ProfileMetadata): Promise<boolean> => {
      const secretKey = decodeNsec(next.nsec);
      const nostrRelays = makeNostrRelays(config.nostrRelays);
      const relays = nostrRelays
        .withRecommendedNostrRelays(relayUrls, recommended)
        .filter(nostrRelays.isRelayUrl);
      const published =
        secretKey !== null &&
        (await publishCandidateProfile(
          secretKey,
          relays,
          config.nostrRelays.allowInsecureLocalhostRelays,
          metadata,
        ));
      reportAppLog({
        tag: published
          ? "identitySwitch.profilePublished"
          : "identitySwitch.profileNotPublished",
        summary: published
          ? "Published the profile under the identity being switched to"
          : "No relay took the profile of the identity being switched to",
        payload: { npub: next.npub, relays: relays.length },
      });
      if (published) saveCachedProfile(kv, next.npub, metadata, nowSeconds());
      return published;
    },
    [config.nostrRelays, kv, recommended, relayUrls],
  );

  const writeSyncedIdentity = useCallback(
    (identity: SyncedIdentityWrite) =>
      runWrite(identityRepository.set(identity)).then(({ ok }) => ok),
    [identityRepository],
  );

  const switchIdentity = useCallback(
    async (
      next: Identity,
      target: IdentitySwitchTarget,
      profile: ProfileMetadata,
    ) => {
      const identitySource = target === "custom" ? "custom" : "derived";
      const changedAtSec = Math.ceil(Date.now() / 1000);
      const switchedAtSec = target === "custom" ? changedAtSec : null;
      // The custom identity stays attached, so the user can come back to it.
      const attach =
        target === "custom"
          ? next.nsec
          : source === "custom"
            ? currentNsec || null
            : null;
      let beaconStopBegan = false;
      const stored = await (async () => {
        if (!forgetCachedLinkAtNextStart(kv, next.npub))
          throw new SecretsNotSaved([FORGET_CACHED_LINK_STORAGE_KEY]);
        if (!(await publishProfileForNewKey(next, profile))) {
          pushToast(t("nostrKeySwitchProfilePublishFailed"));
          return false;
        }
        beaconStopBegan = true;
        if (!(await stopBeaconBeforeIdentityChange(kv)))
          throw new LocalizedError("beaconNotStopped");
        await switchStoredIdentity(
          deviceSecretStore,
          kv,
          { nsec: next.nsec, source: identitySource, switchedAtSec, attach },
          writeSyncedIdentity,
          identitySwitchPause,
        );
        return true;
      })().catch((error: unknown) => {
        reportAppLog({
          tag: "identitySwitch.notSaved",
          summary:
            "The device did not keep the new identity; it stays on the old one",
          payload: { error },
        });
        pushToast(t(localizedErrorKey(error, "nostrIdentitySwitchFailed")));
        return false;
      });
      if (!stored) {
        if (beaconStopBegan) identityChangeAbandoned();
        // A store whose undo failed may hold the new nsec after all; the next start, running on it, settles the record.
        const nsec = await deviceSecretStore
          .read(NOSTR_NSEC_STORAGE_KEY)
          .catch(() => next.nsec);
        if (nsec !== next.nsec) keepCachedLinkAtNextStart(kv);
        return;
      }
      if (currentNsec && currentNsec !== next.nsec)
        await messagesCommands?.appendIdentityChangeNotices({
          changedAtSec,
          identitySource,
        });
      forgetInboundLinks();
      lifecycle.reload();
    },
    [
      currentNsec,
      kv,
      lifecycle,
      messagesCommands,
      publishProfileForNewKey,
      pushToast,
      source,
      t,
      writeSyncedIdentity,
    ],
  );

  /**
   * Checks the identity's profile, then switches. A freshly pasted identity
   * waits for the user to choose its profile; an identity the user already
   * had keeps the profile it has, unless it could not be fetched.
   */
  const startIdentitySwitch = useCallback(
    async (
      nsec: string,
      target: IdentitySwitchTarget,
      chooseProfile: boolean,
    ) => {
      const next = identityOf(nsec);
      const secretKey = next ? decodeNsec(next.nsec) : null;
      if (next === null || secretKey === null) {
        pushToast(t("nostrPasteInvalid"));
        return;
      }
      if (next.nsec === currentNsec) return;
      const pubkey = derivePubkey(secretKey);
      const linkyProfile =
        myProfileMetadata ??
        (currentNpub ? loadCachedProfile(kv, currentNpub)?.metadata : null) ??
        new ProfileMetadata({});
      const cancelled = new Promise<null>((resolve) => {
        cancelCheck.current = () => resolve(null);
      });
      setPending({ phase: "checking", npub: next.npub, pubkey, target });
      const checked = await Promise.race([
        checkIdentityForSwitch({
          fetchProfile,
          lookupOwnedAddress: () =>
            fetchOwnedLightningAddress(config.npubCash.serverUrl, secretKey),
          npub: next.npub,
          pubkey,
          target,
        }),
        cancelled,
      ]);
      cancelCheck.current = null;
      if (!checked) return;
      const { check, lightningAddress } = checked;
      if (check.kind === "none" || (check.kind === "found" && !chooseProfile)) {
        setPending({ phase: "switching", npub: next.npub, pubkey, target });
        try {
          await switchIdentity(
            next,
            target,
            profileForIdentitySwitch({
              lightningAddress,
              linkyProfile,
              nostrProfile: check.kind === "found" ? check.metadata : null,
              source: check.kind === "found" ? "nostr" : "linky",
            }),
          );
        } finally {
          setPending(null);
        }
        return;
      }
      setPending({
        phase: "choosing",
        check,
        lightningAddress,
        linkyProfile,
        npub: next.npub,
        nsec: next.nsec,
        pubkey,
        target,
      });
    },
    [
      config.npubCash.serverUrl,
      currentNpub,
      currentNsec,
      fetchProfile,
      kv,
      myProfileMetadata,
      pushToast,
      setPending,
      switchIdentity,
      t,
    ],
  );

  const runBusy = useCallback(
    async (work: () => Promise<void>) => {
      if (busy) return;
      setBusy(true);
      try {
        await work();
      } finally {
        setBusy(false);
      }
    },
    [busy],
  );

  const changeSigner = useCallback(
    (app: SignerApp | null) =>
      runBusy(async () => {
        const local = identityFromNsec(currentNsec);
        if (!local || (app && !seed)) return;
        let stopped = false;
        try {
          const next = app ? await connectSigner(app) : null;
          if (app && !next) return;
          if (
            !forgetCachedLinkAtNextStart(
              kv,
              encodeNpub(next?.pubkey ?? local.pubkey),
            )
          )
            throw new Error("Storage unavailable");
          stopped = true;
          if (!(await stopBeaconBeforeIdentityChange(kv)))
            throw new LocalizedError("beaconNotStopped");
          if (next && !signer) await forgetPushRegistration(currentNsec);
          saveSigner(local.pubkey, next);
          forgetInboundLinks();
          lifecycle.reload();
        } catch (error) {
          if (stopped) {
            identityChangeAbandoned();
            keepCachedLinkAtNextStart(kv);
          }
          pushToast(t(localizedErrorKey(error, "signerFailed")));
        }
      }),
    [currentNsec, kv, lifecycle, pushToast, runBusy, seed, signer, t],
  );

  const pasteCustomIdentity = useCallback(
    () =>
      runBusy(async () => {
        if (!seed) {
          pushToast(t("seedMissing"));
          return;
        }
        const text = (await readClipboardText()).trim();
        if (!text) {
          pushToast(t("pasteEmpty"));
          return;
        }
        await startIdentitySwitch(text, "custom", true);
      }),
    [pushToast, runBusy, seed, startIdentitySwitch, t],
  );

  const switchToDerived = useCallback(
    () =>
      runBusy(async () => {
        if (derived) await startIdentitySwitch(derived.nsec, "default", false);
      }),
    [derived, runBusy, startIdentitySwitch],
  );

  const switchToAttached = useCallback(
    () =>
      runBusy(async () => {
        if (attached) await startIdentitySwitch(attached.nsec, "custom", false);
      }),
    [attached, runBusy, startIdentitySwitch],
  );

  const removeAttached = useCallback(async () => {
    if (!attached || attached.nsec === currentNsec) return;
    await deviceSecretStore.remove(NOSTR_ATTACHED_NSEC_STORAGE_KEY);
    setAttached(null);
    reportAppLog({
      tag: "identitySwitch.attachedRemoved",
      summary: "User removed the attached custom identity from this device",
      payload: { npub: attached.npub },
    });
  }, [attached, currentNsec]);

  const answerPendingSwitch = useCallback(
    async (choice: IdentityProfileSource | null) => {
      if (pending?.phase === "checking" && choice === null) {
        cancelCheck.current?.();
        setPending(null);
        reportAppLog({
          tag: "identitySwitch.profileChosen",
          summary: "User cancelled the identity switch during its check",
          links: { pubkey: pending.pubkey },
          payload: {
            check: "checking",
            choice: "cancel",
            target: pending.target,
          },
        });
        return;
      }
      if (pending?.phase !== "choosing" || busy) return;
      const { check, lightningAddress, linkyProfile, nsec, pubkey, target } =
        pending;
      reportAppLog({
        tag: "identitySwitch.profileChosen",
        summary:
          choice === null
            ? "User cancelled the identity switch"
            : `User switched identity using the ${choice} profile`,
        links: { pubkey },
        payload: { check: check.kind, choice: choice ?? "cancel", target },
      });
      const next = identityOf(nsec);
      if (choice === null || next === null) {
        setPending(null);
        return;
      }
      setBusy(true);
      try {
        await switchIdentity(
          next,
          target,
          profileForIdentitySwitch({
            lightningAddress,
            linkyProfile,
            nostrProfile: check.kind === "found" ? check.metadata : null,
            source: choice,
          }),
        );
      } finally {
        setPending(null);
        setBusy(false);
      }
    },
    [busy, pending, setPending, switchIdentity],
  );

  return {
    lang,
    source,
    currentNsec: signer ? "" : currentNsec,
    signer,
    changeSigner,
    hasSeed: seed.length > 0,
    derived,
    attached,
    pending,
    busy,
    pasteCustomIdentity,
    switchToDerived,
    switchToAttached,
    removeAttached,
    answerPendingSwitch,
  };
};
