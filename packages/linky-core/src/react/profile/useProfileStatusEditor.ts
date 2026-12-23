import { isFeatureEnabled } from "../../platform/features";
import { StatusDraft } from "@linky-fit/linkstr";
import {
  useAtom,
  useAtomValue,
  useLinkstrCommands,
} from "@linky-fit/linkstr-react";
import { Exit } from "effect";
import React from "react";
import {
  type ProfileStatusCurrency,
  parseProfileGeneralStatus,
} from "../../lib/nostrStatus";
import { saveCachedStatus } from "../../lib/profileCache";
import { nowSeconds } from "../../utils/time";
import { runWrite } from "../../lib/storeWrite";
import {
  myProfileAtom,
  profileStatusSavingAtom,
} from "../../state/contacts/profiles";
import { platformAtom } from "../../state/platform";
import { currentNpubAtom, currentNsecAtom } from "../../state/session/session";
import { useSetting, useSettingsRepository } from "../useLinksync";
import { useSetStatus } from "../shell";
import { useTranslation } from "../useTranslation";
import { useUpdateMyProfile } from "./useProfileEditor";
import { useOwnProxyPaymentCurrencies } from "./useProxyPaymentCurrencies";

interface UseProfileStatusEditorResult {
  profileStatusIsSaving: boolean;
  selectedProfileStatusCurrencies: readonly ProfileStatusCurrency[];
  toggleProfileStatusCurrency: (
    currency: ProfileStatusCurrency,
  ) => Promise<boolean>;
}

/**
 * The currencies the user pays bank transfers in for their contacts, and
 * withdrawing any old public currency list when the selection changes.
 */
export const useProfileStatusEditor = (): UseProfileStatusEditorResult => {
  const { t } = useTranslation();
  const setStatus = useSetStatus();
  const { kv } = useAtomValue(platformAtom);
  const currentNpub = useAtomValue(currentNpubAtom);
  const currentNsec = useAtomValue(currentNsecAtom);
  const myProfileStatus = useAtomValue(myProfileAtom, (my) => my.status);
  const updateMyProfile = useUpdateMyProfile();
  const setMyProfileStatus = React.useCallback(
    (status: string | null) => updateMyProfile({ status }),
    [updateMyProfile],
  );
  const [profileStatusIsSaving, setProfileStatusIsSaving] = useAtom(
    profileStatusSavingAtom,
  );

  const { publishStatus } = useLinkstrCommands();
  const settingsRepository = useSettingsRepository();
  const currenciesSetting = useSetting("proxyPaymentCurrencies");
  const selectedProfileStatusCurrencies = useOwnProxyPaymentCurrencies();

  const toggleProfileStatusCurrency = React.useCallback(
    async (currency: ProfileStatusCurrency) => {
      if (!isFeatureEnabled("proxyPayments") || profileStatusIsSaving)
        return false;
      if (!currentNpub || !currentNsec) {
        setStatus(t("profileMissingNpub"));
        return false;
      }

      const currentSelection = selectedProfileStatusCurrencies;
      const nextSelection = currentSelection.includes(currency)
        ? currentSelection.filter((value) => value !== currency)
        : [...currentSelection, currency];
      const restoreSetting = () =>
        runWrite(
          currenciesSetting === null
            ? settingsRepository.remove("proxyPaymentCurrencies")
            : settingsRepository.set(
                "proxyPaymentCurrencies",
                currenciesSetting,
              ),
        );
      const previous = parseProfileGeneralStatus(myProfileStatus);
      const nextStatus = previous.text;
      setProfileStatusIsSaving(true);

      try {
        const written = await runWrite(
          settingsRepository.set("proxyPaymentCurrencies", nextSelection),
        );
        if (!written.ok) throw new Error(written.error);
        if (previous.currencies.length === 0) return true;
        const exit = await publishStatus(
          new StatusDraft({ content: nextStatus ?? "" }),
        );
        if (Exit.isFailure(exit)) {
          await restoreSetting();
          throw new Error("publish failed");
        }
        setMyProfileStatus(nextStatus);
        saveCachedStatus(kv, currentNpub, nextStatus ?? "", nowSeconds());
        return true;
      } catch (error) {
        setStatus(`${t("errorPrefix")}: ${String(error ?? "unknown")}`);
        return false;
      } finally {
        setProfileStatusIsSaving(false);
      }
    },
    [
      currenciesSetting,
      currentNpub,
      currentNsec,
      kv,
      myProfileStatus,
      profileStatusIsSaving,
      publishStatus,
      selectedProfileStatusCurrencies,
      settingsRepository,
      setMyProfileStatus,
      setProfileStatusIsSaving,
      setStatus,
      t,
    ],
  );

  return {
    profileStatusIsSaving,
    selectedProfileStatusCurrencies,
    toggleProfileStatusCurrency,
  };
};
