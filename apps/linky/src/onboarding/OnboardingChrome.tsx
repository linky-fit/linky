import { StatusDraft } from "@linky-fit/linkstr";
import {
  linkstrConfigAtom,
  RegistryContext,
  useAtom,
  useAtomSet,
  useLinkstrCommands,
} from "@linky-fit/linkstr-react";
import {
  isLang,
  type I18nKey,
  type Lang,
} from "@linky-fit/linky-core/i18n/index";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import {
  draftNewAccount,
  identitySecretsFromSlip39,
  newAccountProfile,
  parseRestoreInput,
} from "@linky-fit/linky-core/lib/accountSetup";
import { buildLoreleiAvatarUrl } from "@linky-fit/linky-core/lib/derivedProfile";
import { buildLinkstrConfig } from "@linky-fit/linky-core/lib/linkstrConfig";
import {
  saveCachedProfile,
  saveCachedStatus,
} from "@linky-fit/linky-core/lib/profileCache";
import {
  useSetLang,
  useTranslation,
} from "@linky-fit/linky-core/react/useTranslation";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { CASHU_ONBOARDING_SET_MAIN_MINT_STORAGE_KEY } from "@linky-fit/linky-core/utils/constants";
import { makeNostrRelays } from "@linky-fit/linky-core/utils/nostrRelays";
import { loadRecommendedRelays } from "@linky-fit/linky-core/utils/recommendedRelays";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
import { getUnknownErrorMessage } from "@linky-fit/linky-core/utils/unknown";
import {
  IconButton,
  ListRow,
  Row,
  ScrollView,
  Sheet,
  Stack,
  Text,
} from "@linky-fit/ui";
import { Exit } from "effect";
import { useContext, useMemo, useState, type ReactNode } from "react";
import { KeyboardAvoidingView } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { COLOR_MODE_PREFERENCES, colorModePreferenceAtom } from "../colorMode";
import { uploadProfilePicture } from "../files/privateFileUpload";
import { inboundLinks } from "../links/pendingLinks";
import { linkstrStorage } from "../platform/linkstrStorage";
import { triggerPasswordManagerSeedSave } from "../platform/seedPasswordSave";
import {
  adoptAccountAlone,
  OnboardingContext,
  type Onboarding,
  type ProfileDraft,
} from "./onboarding";

const LANGUAGE_LABELS = {
  cs: "czech",
  de: "german",
  en: "english",
  pt: "portuguese",
  sk: "slovak",
} as const satisfies Record<Lang, I18nKey>;

export function OnboardingProvider({ children }: { children: ReactNode }) {
  const registry = useContext(RegistryContext);
  const { lang, t } = useTranslation();
  const setLinkstrConfig = useAtomSet(linkstrConfigAtom);
  const { publishProfile, publishStatus } = useLinkstrCommands();
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<ProfileDraft | null>(null);

  const onboarding = useMemo<Onboarding>(() => {
    const ports = () => registry.get(platformAtom);
    const updateDraft = (u: Partial<ProfileDraft>) =>
      setDraft((cur) => (cur ? { ...cur, ...u } : cur));
    const whileBusy = async <A,>(work: () => Promise<A>): Promise<A> => {
      setBusy(true);
      try {
        return await work();
      } finally {
        setBusy(false);
      }
    };
    const publishNewProfile = async (account: ProfileDraft) => {
      const picture = await uploadProfilePicture(
        account.pictureUrl,
        account.nsec,
      );
      const { kv, config } = ports();
      const relays = makeNostrRelays(config.nostrRelays).recommendedNostrRelays(
        loadRecommendedRelays(kv, config.recommendedRelays),
      );
      const cfg = buildLinkstrConfig({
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
      const metadata = newAccountProfile({
        name: account.name,
        lnAddress: account.lnAddress,
        picture,
      });
      if (Exit.isFailure(await publishProfile(metadata)))
        throw new Error("nostr publish failed");
      saveCachedProfile(kv, account.npub, metadata, nowSeconds());
      if (Exit.isSuccess(await publishStatus(new StatusDraft({ content: "" }))))
        saveCachedStatus(kv, account.npub, "", nowSeconds());
    };

    return {
      busy,
      draft,
      createAccount: () =>
        whileBusy(async () => {
          const created = await draftNewAccount(lang);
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
          pictureUrl: buildLoreleiAvatarUrl(crypto.randomUUID()),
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
            const secrets = await identitySecretsFromSlip39(
              draft.nsec,
              draft.slip39Seed,
            );
            if (secrets === null) throw new Error(t("onboardingCreateFailed"));
            const adopted = await adoptAccountAlone(ports(), secrets, false);
            if (adopted._tag === "SecretsUnavailable") {
              updateDraft({
                error: `${t("secretsUnavailableTitle")}. ${t("secretsUnavailableBody")}`,
              });
              return;
            }
            if (adopted._tag === "Adopted")
              ports().kv.setItem(
                CASHU_ONBOARDING_SET_MAIN_MINT_STORAGE_KEY,
                "1",
              );
            inboundLinks.carryAcrossReload();
            ports().lifecycle.reload();
          } catch (error) {
            const msg = getUnknownErrorMessage(error, "unknown");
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
          const parsed = await parseRestoreInput(backup);
          if (parsed._tag === "Empty") return "empty";
          if (parsed._tag === "Invalid") return "invalid";
          try {
            const adopted = await adoptAccountAlone(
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
              payload: { error: getUnknownErrorMessage(error, "unknown") },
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
    <OnboardingContext.Provider value={onboarding}>
      {children}
    </OnboardingContext.Provider>
  );
}

export function OnboardingStep({
  onBack,
  showAppearance = false,
  busy = false,
  actions,
  children,
}: {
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
  const [preference, setPreference] = useAtom(colorModePreferenceAtom);
  const appearance = COLOR_MODE_PREFERENCES[preference];

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
      <Stack
        flex={1}
        gap="$none"
        backgroundColor="$background"
        paddingTop={insets.top}
        paddingBottom={insets.bottom}
      >
        <Row paddingHorizontal="$lg" paddingVertical="$sm" gap="$xs">
          {onBack ? (
            <IconButton
              icon="ChevronLeft"
              size="sm"
              accessibilityLabel={t("back")}
              onPress={onBack}
              disabled={busy}
            />
          ) : null}
          <Stack flex={1} />
          <IconButton
            icon="Languages"
            size="sm"
            accessibilityLabel={t("language")}
            onPress={() => setLanguagesOpen(true)}
            disabled={busy}
          />
          {showAppearance ? (
            <IconButton
              icon={appearance.icon}
              size="sm"
              accessibilityLabel={`${t("appearance")}: ${t(appearance.label)}`}
              onPress={() => setPreference(appearance.next)}
            />
          ) : null}
        </Row>
        <ScrollView
          flex={1}
          contentContainerStyle={{ flexGrow: 1 }}
          keyboardShouldPersistTaps="handled"
        >
          <Stack
            flexGrow={1}
            justifyContent="center"
            gap="$xl"
            paddingHorizontal="$xl"
            paddingVertical="$xxl"
            width="100%"
            maxWidth="$sheetWidth"
            alignSelf="center"
          >
            {children}
          </Stack>
        </ScrollView>
        <Stack
          gap="$sm"
          paddingHorizontal="$xl"
          paddingTop="$xs"
          paddingBottom="$lg"
          width="100%"
          maxWidth="$sheetWidth"
          alignSelf="center"
        >
          {actions}
        </Stack>
        <Sheet
          open={languagesOpen}
          onOpenChange={setLanguagesOpen}
          title={t("language")}
        >
          {Object.entries(LANGUAGE_LABELS).map(([option, labelKey]) => (
            <ListRow
              key={option}
              title={t(labelKey)}
              selected={lang === option}
              chevron={false}
              onPress={() => {
                if (isLang(option)) setLang(option);
                setLanguagesOpen(false);
              }}
            />
          ))}
        </Sheet>
      </Stack>
    </KeyboardAvoidingView>
  );
}

export function StepHeading({
  title,
  hint,
}: {
  readonly title: string;
  readonly hint?: string | undefined;
}) {
  return (
    <Stack gap="$xs">
      <Text variant="heading" textAlign="center">
        {title}
      </Text>
      {hint ? (
        <Text color="$colorMuted" textAlign="center">
          {hint}
        </Text>
      ) : null}
    </Stack>
  );
}
