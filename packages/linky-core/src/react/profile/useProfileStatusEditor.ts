import { StatusDraft } from "@linky-fit/linkstr";
import * as LR from "@linky-fit/linkstr-react";
import { Exit } from "effect";
import * as ns from "../../lib/nostrStatus";
import { saveCachedStatus } from "../../lib/profileCache";
import { runWrite } from "../../lib/storeWrite";
import * as prof from "../../state/contacts/profiles";
import { platformAtom } from "../../state/platform";
import * as sess from "../../state/session/session";
import { nowSeconds } from "../../utils/time";
import { useSetStatus } from "../shell";
import { useSetting, useSettingsRepository } from "../useLinksync";
import { useTranslation } from "../useTranslation";
import { useUpdateMyProfile } from "./useProfileEditor";
import { useOwnProxyPaymentCurrencies } from "./useProxyPaymentCurrencies";

export const useProfileStatusEditor = () => {
  const { t } = useTranslation();
  const setStatus = useSetStatus();
  const { kv } = LR.useAtomValue(platformAtom);
  const npub = LR.useAtomValue(sess.currentNpubAtom);
  const nsec = LR.useAtomValue(sess.currentNsecAtom);
  const myStatus = LR.useAtomValue(prof.myProfileAtom, (m) => m.status);
  const updMy = useUpdateMyProfile();
  const [saving, setSaving] = LR.useAtom(prof.profileStatusSavingAtom);
  const { publishStatus } = LR.useLinkstrCommands();
  const repo = useSettingsRepository();
  const setting = useSetting("proxyPaymentCurrencies");
  const selected = useOwnProxyPaymentCurrencies();
  const toggleProfileStatusCurrency = async (c: ns.ProfileStatusCurrency) => {
    if (saving) return;
    if (!npub || !nsec) return setStatus(t("profileMissingNpub"));
    const next = selected.includes(c)
      ? selected.filter((v) => v !== c)
      : [...selected, c];
    const nextSt = ns.buildProfileGeneralStatus({
      currencies: next,
      text: ns.parseProfileGeneralStatus(myStatus).text,
    });
    updMy({ status: nextSt });
    setSaving(true);
    try {
      const wrote = await runWrite(repo.set("proxyPaymentCurrencies", next));
      if (!wrote.ok) throw new Error(wrote.error);
      if (
        Exit.isFailure(
          await publishStatus(new StatusDraft({ content: nextSt ?? "" })),
        )
      ) {
        const undo =
          setting === null
            ? repo.remove("proxyPaymentCurrencies")
            : repo.set("proxyPaymentCurrencies", setting);
        await runWrite(undo);
        throw new Error("publish failed");
      }
      saveCachedStatus(kv, npub, nextSt ?? "", nowSeconds());
    } catch (e) {
      updMy({ status: myStatus });
      setStatus(`${t("errorPrefix")}: ${String(e ?? "unknown")}`);
    } finally {
      setSaving(false);
    }
  };
  return {
    profileStatusIsSaving: saving,
    selectedProfileStatusCurrencies: selected,
    toggleProfileStatusCurrency,
  };
};
