import { StatusDraft } from "@linky-fit/linkstr";
import * as Links from "@linky-fit/linkstr-react";
import * as Index from "@linky-fit/linky-core/i18n/index";
import { LANGUAGE_LABEL_KEYS } from "@linky-fit/linky-core/i18n/languageLabels";
import { reportAppLog } from "@linky-fit/linky-core/inspector";
import * as LCon from "@linky-fit/linky-core/lib/contacts";
import * as LM from "@linky-fit/linky-core/lib/misc";
import { useSetLang, useTranslation } from "@linky-fit/linky-core/react/misc";
import { platformAtom } from "@linky-fit/linky-core/state/session";
import * as U from "@linky-fit/linky-core/utils";
import * as UI from "@linky-fit/ui";
import { Exit } from "effect";
import { useContext, useMemo, useState, type ReactNode } from "react";
import { KeyboardAvoidingView } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { COLOR_MODE_PREFERENCES, colorModePreferenceAtom } from "../colorMode";
import { uploadProfilePicture } from "../files/usePickFiles";
import { inboundLinks } from "../links/pendingLinks";
import { triggerPasswordManagerSeedSave } from "../platform/device";
import { linkstrStorage } from "../platform/storage";
import * as Onboa from "./onboarding";
export function OnboardingProvider({ children }: { children: ReactNode }) {
  const registry = useContext(Links.RegistryContext);
  const { lang, t } = useTranslation();
  const setLinkstrConfig = Links.useAtomSet(Links.linkstrConfigAtom);
  const { publishProfile, publishStatus } = Links.useLinkstrCommands();
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<Onboa.ProfileDraft | null>(null);
  const onboarding = useMemo<Onboa.Onboarding>(() => {
    const ports = () => registry.get(platformAtom);
    const updateDraft = (u: Partial<Onboa.ProfileDraft>) =>
      setDraft((cur) => (cur ? { ...cur, ...u } : cur));
    const whileBusy = async <A,>(work: () => Promise<A>): Promise<A> => {
      setBusy(true);
      try {
        return await work();
      } finally {
        setBusy(false);
      }
    };
    const publishNewProfile = async (account: Onboa.ProfileDraft) => {
      const picture = await uploadProfilePicture(
        account.pictureUrl,
        account.nsec,
      );
      const { kv, config } = ports();
      const relays = U.makeNostrRelays(
        config.nostrRelays,
      ).recommendedNostrRelays(
        U.loadRecommendedRelays(kv, config.recommendedRelays),
      );
      const cfg = LM.buildLinkstrConfig({
        nsec: account.nsec,
        fetchRelays: relays,
        inboxCursors: null,
        storage: linkstrStorage,
        nostrRelays: config.nostrRelays,
        inspector: false,
        handledWraps: kv,
      });
      if (cfg === null) throw new Error(t("onboardingCreateFailed"));
      setLinkstrConfig(cfg);
      const metadata = LM.newAccountProfile({
        name: account.name,
        lnAddress: account.lnAddress,
        picture,
      });
      if (Exit.isFailure(await publishProfile(metadata)))
        throw new Error("nostr publish failed");
      LCon.saveCachedProfile(kv, account.npub, metadata, U.nowSeconds());
      if (Exit.isSuccess(await publishStatus(new StatusDraft({ content: "" }))))
        LCon.saveCachedStatus(kv, account.npub, "", U.nowSeconds());
    };
    return {
      busy,
      draft,
      createAccount: () =>
        whileBusy(async () => {
          const created = await LM.draftNewAccount(lang);
          setDraft(created ? { ...created, error: null } : null);
          return created !== null;
        }),
      setName: (name) => updateDraft({ name, error: null }),
      setPhoto: (pictureUrl) => updateDraft({ pictureUrl, error: null }),
      photoFailed: (e) =>
        updateDraft({
          error: `${t("errorPrefix")}: ${String(e ?? "unknown")}`,
        }),
      shuffleAvatar: () =>
        updateDraft({
          pictureUrl: LCon.buildLoreleiAvatarUrl(crypto.randomUUID()),
          error: null,
        }),
      confirmProfile: () =>
        whileBusy(async () => {
          if (draft === null) return;
          if (!draft.name.trim())
            return updateDraft({ error: t("onboardingNameRequired") });
          await triggerPasswordManagerSeedSave({
            displayName: draft.name,
            password: draft.slip39Seed,
          });
          try {
            await publishNewProfile(draft);
            const secrets = await LM.identitySecretsFromSlip39(
              draft.nsec,
              draft.slip39Seed,
            );
            if (secrets === null) throw new Error(t("onboardingCreateFailed"));
            const adopted = await Onboa.adoptAccountAlone(
              ports(),
              secrets,
              false,
            );
            if (adopted._tag === "SecretsUnavailable")
              return updateDraft({
                error: `${t("secretsUnavailableTitle")}. ${t("secretsUnavailableBody")}`,
              });
            if (adopted._tag === "Adopted")
              ports().kv.setItem(
                U.CASHU_ONBOARDING_SET_MAIN_MINT_STORAGE_KEY,
                "1",
              );
            inboundLinks.carryAcrossReload();
            ports().lifecycle.reload();
          } catch (error) {
            const msg = U.getUnknownErrorMessage(error, "unknown");
            reportAppLog({
              tag: "onboarding.createFailed",
              summary: "Creating the account failed",
              payload: { error: msg },
            });
            updateDraft({ error: `${t("errorPrefix")}: ${msg}` });
          }
        }),
      restore: (backup) =>
        whileBusy(async () => {
          const parsed = await LM.parseRestoreInput(backup);
          if (parsed._tag === "Empty") return "empty";
          if (parsed._tag === "Invalid") return "invalid";
          try {
            const adopted = await Onboa.adoptAccountAlone(
              ports(),
              parsed.secrets,
              true,
            );
            if (adopted._tag === "SecretsUnavailable")
              return "secretsUnavailable";
          } catch (error) {
            reportAppLog({
              tag: "onboarding.restoreFailed",
              summary: "Restoring the account failed",
              payload: { error: U.getUnknownErrorMessage(error, "unknown") },
            });
            return "failed";
          }
          inboundLinks.carryAcrossReload();
          ports().lifecycle.reload();
          return "restored";
        }),
    };
  }, [
    busy,
    draft,
    lang,
    publishProfile,
    publishStatus,
    registry,
    setLinkstrConfig,
    t,
  ]);
  return (
    <Onboa.OnboardingContext.Provider value={onboarding}>
      {children}
    </Onboa.OnboardingContext.Provider>
  );
}
export function OnboardingStep(p: {
  readonly onBack?: (() => void) | undefined;
  readonly showAppearance?: boolean;
  readonly busy?: boolean;
  readonly actions: ReactNode;
  readonly children: ReactNode;
}) {
  const { t, lang } = useTranslation();
  const setLang = useSetLang();
  const insets = useSafeAreaInsets();
  const [languagesOpen, setLanguagesOpen] = useState(false);
  const [preference, setPreference] = Links.useAtom(colorModePreferenceAtom);
  const appearance = COLOR_MODE_PREFERENCES[preference];
  const ib = (
    icon: UI.IconName,
    accessibilityLabel: string,
    onPress: () => void,
    disabled?: boolean,
  ) => (
    <UI.IconButton
      icon={icon}
      size="sm"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      disabled={disabled}
    />
  );
  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
      <UI.Stack
        flex={1}
        gap="$none"
        backgroundColor="$background"
        paddingTop={insets.top}
        paddingBottom={insets.bottom}
      >
        <UI.Row paddingHorizontal="$lg" paddingVertical="$sm" gap="$xs">
          {p.onBack && ib("ChevronLeft", t("back"), p.onBack, p.busy)}
          <UI.Stack flex={1} />
          {ib("Languages", t("language"), () => setLanguagesOpen(true), p.busy)}
          {p.showAppearance &&
            ib(
              appearance.icon,
              `${t("appearance")}: ${t(appearance.label)}`,
              () => setPreference(appearance.next),
            )}
        </UI.Row>
        <UI.ScrollView
          flex={1}
          contentContainerStyle={{ flexGrow: 1 }}
          keyboardShouldPersistTaps="handled"
        >
          <UI.Stack
            flexGrow={1}
            justifyContent="center"
            gap="$xl"
            paddingHorizontal="$xl"
            paddingVertical="$xxl"
            width="100%"
            maxWidth="$sheetWidth"
            alignSelf="center"
          >
            {p.children}
          </UI.Stack>
        </UI.ScrollView>
        <UI.Stack
          gap="$sm"
          paddingHorizontal="$xl"
          paddingTop="$xs"
          paddingBottom="$lg"
          width="100%"
          maxWidth="$sheetWidth"
          alignSelf="center"
        >
          {p.actions}
        </UI.Stack>
        <UI.Sheet
          open={languagesOpen}
          onOpenChange={setLanguagesOpen}
          title={t("language")}
        >
          {Object.entries(LANGUAGE_LABEL_KEYS).map(([option, labelKey]) => (
            <UI.ListRow
              key={option}
              title={t(labelKey)}
              selected={lang === option}
              chevron={false}
              onPress={() => {
                if (Index.isLang(option)) setLang(option);
                setLanguagesOpen(false);
              }}
            />
          ))}
        </UI.Sheet>
      </UI.Stack>
    </KeyboardAvoidingView>
  );
}
export function StepHeading(p: {
  readonly title: string;
  readonly hint?: string | undefined;
}) {
  return (
    <UI.Stack gap="$xs">
      <UI.Text variant="heading" textAlign="center">
        {p.title}
      </UI.Text>
      {p.hint && (
        <UI.Text color="$colorMuted" textAlign="center">
          {p.hint}
        </UI.Text>
      )}
    </UI.Stack>
  );
}
