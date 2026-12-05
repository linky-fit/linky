import { useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import React from "react";
import {
  triggerPasswordManagerSeedSave,
  type PasswordManagerSaveResult,
} from "../../../platform/passwordManager";
import { writeBrowserClipboardText } from "../../../platform/clipboard";
import type { IdentityProfileSource } from "@linky-fit/linky-core/state/session/identity";
import { contactsOnboardingHasBackedUpKeysAtom } from "@linky-fit/linky-core/state/contacts/onboarding";
import {
  attachedNpubAtom,
  canSwitchToDefaultIdentityAtom,
  defaultNpubAtom,
  identityCommandsAtom,
  nostrIdentitySourceAtom,
  pendingIdentitySwitchAtom,
  seedMnemonicAtom,
  slip39SeedAtom,
} from "@linky-fit/linky-core/state/session/identity";
import {
  currentNpubAtom,
  currentNsecAtom,
} from "@linky-fit/linky-core/state/session/session";
import { useEffectiveProfile } from "@linky-fit/linky-core/react/profile/useEffectiveProfile";
import { usePushToast, useTranslation } from "../shell";

export const useSeedMnemonic = () => useAtomValue(seedMnemonicAtom);

/** A recovery seed is stored, so tokens can be restored from the mints. */
export const useCanRestoreTokens = () =>
  (useSeedMnemonic() ?? "").trim().length > 0;

/** Identity switches and logout as Settings offers them. */
export const useIdentitySettings = () => {
  const commands = useAtomValue(identityCommandsAtom);
  const answerPendingIdentitySwitch = React.useCallback(
    async (source: IdentityProfileSource | null) =>
      commands?.read().answerPendingIdentitySwitch(source),
    [commands],
  );
  const requestLogout = React.useCallback(
    (options: { evoluConnected: boolean }) =>
      commands?.read().requestLogout(options),
    [commands],
  );
  const requestPasteNostrKeys = React.useCallback(
    async () => commands?.read().requestPasteNostrKeys(),
    [commands],
  );
  const switchToDefaultIdentity = React.useCallback(
    async () => commands?.read().switchToDefaultIdentity(),
    [commands],
  );
  const switchToAttachedIdentity = React.useCallback(
    async () => commands?.read().switchToAttachedIdentity(),
    [commands],
  );
  const removeAttachedIdentity = React.useCallback(
    async () => commands?.read().removeAttachedIdentity(),
    [commands],
  );
  return {
    answerPendingIdentitySwitch,
    attachedIdentityNpub: useAtomValue(attachedNpubAtom),
    canSwitchToDefaultIdentity: useAtomValue(canSwitchToDefaultIdentityAtom),
    derivedIdentityNpub: useAtomValue(defaultNpubAtom),
    nostrIdentitySource: useAtomValue(nostrIdentitySourceAtom),
    pendingIdentitySwitch: useAtomValue(pendingIdentitySwitchAtom),
    removeAttachedIdentity,
    requestLogout,
    requestPasteNostrKeys,
    seedMnemonic: useSeedMnemonic(),
    switchToAttachedIdentity,
    switchToDefaultIdentity,
  };
};

export const useCopyNostrKeys = () => {
  const currentNsec = useAtomValue(currentNsecAtom);
  const pushToast = usePushToast();
  const { t } = useTranslation();
  return React.useCallback(async () => {
    const nsec = (currentNsec ?? "").trim();
    if (!nsec) return;
    await writeBrowserClipboardText(nsec);
    pushToast(t("nostrKeysCopied"));
  }, [currentNsec, pushToast, t]);
};

/** Copying the recovery seed, or handing it to the password manager. */
export const useSeedBackup = () => {
  const slip39Seed = useAtomValue(slip39SeedAtom);
  const setBackedUp = useAtomSet(contactsOnboardingHasBackedUpKeysAtom);
  const currentNpub = useAtomValue(currentNpubAtom);
  const { effectiveProfileName } = useEffectiveProfile();
  const pushToast = usePushToast();
  const { t } = useTranslation();

  const copySeed = React.useCallback(async () => {
    const value = (slip39Seed ?? "").trim();
    if (!value) {
      pushToast(t("seedMissing"));
      return;
    }
    await writeBrowserClipboardText(value);
    setBackedUp(true);
    pushToast(t("seedCopied"));
  }, [pushToast, setBackedUp, slip39Seed, t]);

  const saveSeedToPasswordManager =
    React.useCallback(async (): Promise<PasswordManagerSaveResult> => {
      const password = (slip39Seed ?? "").trim();
      if (!password) return "failed";
      return triggerPasswordManagerSeedSave({
        displayName: effectiveProfileName ?? currentNpub ?? "",
        password,
      });
    }, [currentNpub, effectiveProfileName, slip39Seed]);

  return { copySeed, saveSeedToPasswordManager };
};
