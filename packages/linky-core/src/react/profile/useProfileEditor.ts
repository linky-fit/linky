import { ProfileMetadata, StatusDraft } from "@linky-fit/linkstr";
import * as LR from "@linky-fit/linkstr-react";
import { Exit, Struct } from "effect";
import { useMemo } from "react";
import { buildLoreleiAvatarUrl as avatarUrl } from "../../lib/derivedProfile";
import * as ns from "../../lib/nostrStatus";
import * as pc from "../../lib/profileCache";
import * as prof from "../../state/contacts/profiles";
import { platformAtom } from "../../state/platform";
import * as sess from "../../state/session/session";
import { getBestNostrName } from "../../utils/formatting";
import { getProfileNip05 } from "../../utils/nostrNip05";
import { getOwnLightningAddressInputCandidate as ownCand } from "../../utils/npubCashUsernameClaim";
import { nowSeconds } from "../../utils/time";
import { isHttpUrl } from "../../utils/validation";
import type { ContactsNavigate } from "../contacts/contactsDestination";
import { useAtomPatch, useRegistry } from "../helpers";
import { useSetStatus, useTranslation } from "../shell";
import { useLatest } from "../useLatest";
import { useOwnProxyPaymentCurrencies } from "./useProxyPaymentCurrencies";

export const useUpdateMyProfile = () => useAtomPatch(prof.myProfileAtom);
export interface ProfileEditorPlatform {
  readonly preparePicture: (picture: string, nsec: string) => Promise<string>;
  readonly avatarCache: pc.AvatarCache | null;
  readonly navigate: ContactsNavigate;
}
const norm = (s?: string | null) => (s ?? "").trim().toLowerCase();
const OMIT = [
  "name",
  "displayName",
  "lud16",
  "lud06",
  "nip05",
  "picture",
] as const;
const FIELDS = ["name", "lnAddress", "picture", "status"] as const;
export const useProfileEditor = ({
  avatarCache,
  navigate,
  preparePicture,
}: ProfileEditorPlatform) => {
  const { kv } = LR.useAtomValue(platformAtom);
  const { t } = useTranslation();
  const setStatus = useSetStatus();
  const reg = useRegistry();
  const d = LR.useAtomValue(prof.profileDraftAtom);
  const upd = useAtomPatch(prof.profileDraftAtom);
  const updMy = useUpdateMyProfile();
  const setMeta = LR.useAtomSet(prof.myProfileMetadataAtom);
  const npub = LR.useAtomValue(sess.currentNpubAtom);
  const nsec = LR.useAtomValue(sess.currentNsecAtom);
  const myMeta = LR.useAtomValue(prof.myProfileMetadataAtom);
  const myStatus = LR.useAtomValue(prof.myProfileAtom, (m) => m.status);
  const ownCur = useOwnProxyPaymentCurrencies();
  const eff = LR.useAtomValue(prof.effectiveProfileAtom);
  const owned = LR.useAtomValue(prof.ownedLightningAddressesAtom);
  const { publishProfile, publishStatus } = LR.useLinkstrCommands();
  const init = d.initial;
  const dirty = Boolean(
    d.editing && init && FIELDS.some((k) => d[k].trim() !== init[k].trim()),
  );
  const cand = ownCand(d.lnAddress);
  const addr = cand?.lightningAddress;
  const known =
    addr &&
    (addr === norm(eff.effectiveMyLightningAddress) ||
      addr === norm(eff.defaultLightningAddress) ||
      owned.addresses.some((a) => norm(a) === addr));
  const unconf = addr && !known ? cand : null;
  const errMsg = (e: unknown) =>
    setStatus(`${t("errorPrefix")}: ${String(e ?? "unknown")}`);
  const save = async () => {
    if (unconf || reg.get(prof.profileDraftAtom).saving) return;
    upd({ saving: true });
    try {
      if (!npub || !nsec) return setStatus(t("profileMissingNpub"));
      const name = d.name.trim();
      const ln = (cand?.lightningAddress ?? d.lnAddress).trim();
      const picture = await preparePicture(d.picture, nsec);
      const status = d.status.trim();
      const nextSt = ns.buildProfileGeneralStatus({
        currencies: ownCur,
        text: d.status,
      });
      const prev = myMeta ?? pc.loadCachedProfile(kv, npub)?.metadata ?? null;
      const nip05 = getProfileNip05(ln, prev?.nip05);
      const base = prev ? Struct.omit(prev, OMIT) : {};
      const nextMeta = new ProfileMetadata({
        ...base,
        ...(name ? { name, displayName: name } : {}),
        ...(ln
          ? { lud16: ln, ...(prev?.lud06 ? { lud06: prev.lud06 } : {}) }
          : {}),
        ...(nip05 ? { nip05 } : {}),
        ...(picture ? { picture } : {}),
      });
      if (
        Exit.isFailure(
          await publishStatus(new StatusDraft({ content: nextSt ?? "" })),
        )
      )
        throw new Error("status publish failed");
      if (Exit.isFailure(await publishProfile(nextMeta)))
        throw new Error("publish failed");
      const now = nowSeconds();
      pc.saveCachedProfile(kv, npub, nextMeta, now);
      pc.saveCachedStatus(kv, npub, nextSt ?? "", now);
      setMeta(nextMeta);
      updMy({
        name: name || null,
        lnAddress: ln || null,
        picture: picture || null,
        status: nextSt,
      });
      void (!picture || !isHttpUrl(picture)
        ? avatarCache?.delete(npub)
        : avatarCache?.cache(npub, picture));
      upd({
        lnAddress: ln,
        name,
        picture,
        status,
        editing: false,
        initial: null,
      });
      navigate({ kind: "profile" });
    } catch (e) {
      errMsg(e);
    } finally {
      upd({ saving: false });
    }
  };
  const toggle = () => {
    if (d.editing) return upd({ editing: false, initial: null });
    const name =
      (myMeta ? getBestNostrName(myMeta) : null) ??
      eff.effectiveProfileName ??
      "";
    const pic = (myMeta?.picture ?? eff.effectiveProfilePicture ?? "").trim();
    const gen = avatarUrl(npub ?? name);
    const custom = pic && pic !== gen ? pic : "";
    const status = ns.parseProfileGeneralStatus(myStatus).text ?? "";
    const initial = {
      name,
      lnAddress: eff.effectiveMyLightningAddress ?? "",
      picture: pic || gen,
      status,
    };
    const pictureKind = custom ? ("custom" as const) : ("generated" as const);
    upd({
      ...initial,
      customPictureUrl: custom,
      editing: true,
      initial,
      pictureKind,
    });
  };
  const fnRef = useLatest({ save, toggle, errMsg });
  const stable = useMemo(
    () => ({
      onProfilePhotoError: (e: unknown) => fnRef.current.errMsg(e),
      onProfilePhotoSelected: (u: string) =>
        upd({ customPictureUrl: u, pictureKind: "custom", picture: u }),
      setIsProfileEditing: (editing: boolean) => upd({ editing }),
      toggleProfileEditing: () => fnRef.current.toggle(),
    }),
    [fnRef, upd],
  );
  return {
    ...stable,
    isProfileEditing: d.editing,
    profileCustomPictureUrl: d.customPictureUrl,
    profileEditLnAddress: d.lnAddress,
    profileEditName: d.name,
    profileEditPicture: d.picture,
    profileEditStatus: d.status,
    profileEditsSavable:
      dirty && Boolean(npub && nsec) && !(owned.loading && unconf),
    profileIsSaving: d.saving,
    profileSelectedPictureKind: d.pictureKind,
    saveProfileEdits: save,
    setProfileEditLnAddress: (lnAddress: string) => upd({ lnAddress }),
    setProfileEditName: (name: string) => upd({ name }),
    setProfileEditStatus: (status: string) => upd({ status }),
    shuffleProfileAvatar: () =>
      upd({
        pictureKind: "generated",
        picture: avatarUrl(crypto.randomUUID()),
      }),
    unregisteredOwnLightningAddress: owned.loading ? null : unconf,
  };
};
