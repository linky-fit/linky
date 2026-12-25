import { connectSigner, saveSigner } from "../platform/nip55";
import { decodeNpub, StatusDraft } from "@linky-fit/linkstr";
import {
  linkstrConfigAtom,
  RegistryContext,
  useAtomSet,
  useLinkstrCommands,
} from "@linky-fit/linkstr-react";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { reportProfilePhotoFailed } from "@linky-fit/linky-core/lib/profilePicture";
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
import { publishFailureName } from "@linky-fit/linky-core/lib/publishFailure";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { makeNostrRelays } from "@linky-fit/linky-core/utils/nostrRelays";
import { loadRecommendedRelays } from "@linky-fit/linky-core/utils/recommendedRelays";
import {
  LocalizedError,
  localizedErrorKey,
} from "@linky-fit/linky-core/utils/localizedError";
import { getUnknownErrorMessage } from "@linky-fit/linky-core/utils/unknown";
import { Exit } from "effect";
import { useContext, useMemo, useState, type ReactNode } from "react";
import { inboundLinks } from "../links/pendingLinks";
import { uploadProfilePicture } from "../files/privateFileUpload";
import { linkstrStorage } from "../platform/linkstrStorage";
import { triggerPasswordManagerSeedSave } from "../platform/seedPasswordSave";
import { adoptAccountAlone } from "./adoptAccountAlone";
import {
  OnboardingContext,
  type Onboarding,
  type ProfileDraft,
} from "./onboarding";

/** The signed-out flow's state, shared by its screens. */
export function OnboardingProvider({ children }: { children: ReactNode }) {
  const registry = useContext(RegistryContext);
  const { lang, t } = useTranslation();
  const setLinkstrConfig = useAtomSet(linkstrConfigAtom);
  const { publishProfile, publishStatus } = useLinkstrCommands();
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<ProfileDraft | null>(null);

  const onboarding = useMemo<Onboarding>(() => {
    const ports = () => registry.get(platformAtom);
    const secretsUnavailableMessage = `${t("secretsUnavailableTitle")}. ${t("secretsUnavailableBody")}`;
    const updateDraft = (update: Partial<ProfileDraft>) =>
      setDraft((current) => (current ? { ...current, ...update } : current));
    const whileBusy = async <A,>(work: () => Promise<A>): Promise<A> => {
      setBusy(true);
      try {
        return await work();
      } finally {
        setBusy(false);
      }
    };

    const publishNewProfile = async (account: ProfileDraft) => {
      // A photo goes to the Blossom server first, as in the Vite app; a generated avatar is already a URL.
      const picture = await uploadProfilePicture(
        account.pictureUrl,
        account.nsec,
      ).catch((error: unknown) => {
        throw new LocalizedError("listingImageUploadFailed", error);
      });
      const { kv, config } = ports();
      const relays = makeNostrRelays(config.nostrRelays).recommendedNostrRelays(
        loadRecommendedRelays(kv, config.recommendedRelays),
      );
      const linkstrConfig = buildLinkstrConfig({
        nsec: account.nsec,
        fetchRelays: relays,
        inboxCursors: null,
        storage: linkstrStorage,
        nostrRelays: config.nostrRelays,
        inspector: false,
        handledWraps: kv,
      });
      if (linkstrConfig === null)
        throw new LocalizedError("onboardingCreateFailed");
      setLinkstrConfig(linkstrConfig);
      const metadata = newAccountProfile({
        name: account.name,
        lnAddress: account.lnAddress,
        picture,
      });
      const published = await publishProfile(metadata);
      if (Exit.isFailure(published))
        throw new LocalizedError(
          "onboardingPublishFailed",
          publishFailureName(published.cause),
        );
      saveCachedProfile(kv, account.npub, metadata, nowSeconds());
      // Contact suggestions find new users by their status; without it only discovery suffers.
      const status = await publishStatus(new StatusDraft({ content: "" }));
      if (Exit.isSuccess(status))
        saveCachedStatus(kv, account.npub, "", nowSeconds());
    };

    return {
      busy,
      draft,
      createWithSigner: (app) =>
        whileBusy(async () => {
          try {
            const binding = await connectSigner(app);
            if (!binding) return true;
            const account = await draftNewAccount(lang);
            if (!account) return false;
            const local = decodeNpub(account.npub);
            const secrets = await identitySecretsFromSlip39(
              account.nsec,
              account.slip39Seed,
            );
            if (!local || !secrets) return false;
            await triggerPasswordManagerSeedSave({
              displayName: account.name,
              password: account.slip39Seed,
            });
            saveSigner(local, binding);
            const adopted = await adoptAccountAlone(ports(), secrets, false);
            if (adopted._tag !== "Adopted") {
              saveSigner(local, null);
              return false;
            }
            inboundLinks.carryAcrossReload();
            ports().lifecycle.reload();
            return true;
          } catch {
            return false;
          }
        }),
      createAccount: () =>
        whileBusy(async () => {
          const created = await draftNewAccount(lang);
          setDraft(created ? { ...created, error: null } : null);
          return created !== null;
        }),
      setName: (name) => updateDraft({ name, error: null }),
      setPhoto: (pictureUrl) => updateDraft({ pictureUrl, error: null }),
      photoFailed: (error) => {
        reportProfilePhotoFailed(error);
        updateDraft({
          error: t(localizedErrorKey(error, "chatImageLoadFailed")),
        });
      },
      shuffleAvatar: () =>
        updateDraft({
          pictureUrl: buildLoreleiAvatarUrl(crypto.randomUUID()),
          error: null,
        }),
      confirmProfile: () =>
        whileBusy(async () => {
          if (draft === null) return;
          if (!draft.name.trim()) {
            updateDraft({ error: t("onboardingNameRequired") });
            return;
          }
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
            if (secrets === null)
              throw new LocalizedError("onboardingCreateFailed");
            const adopted = await adoptAccountAlone(ports(), secrets, false);
            if (adopted._tag === "SecretsUnavailable") {
              updateDraft({ error: secretsUnavailableMessage });
              return;
            }
            inboundLinks.carryAcrossReload();
            ports().lifecycle.reload();
          } catch (error) {
            reportAppLog({
              tag: "onboarding.createFailed",
              summary: "Creating the account failed",
              payload: { error: getUnknownErrorMessage(error, "unknown") },
            });
            updateDraft({
              error: t(localizedErrorKey(error, "onboardingCreateFailed")),
            });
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
