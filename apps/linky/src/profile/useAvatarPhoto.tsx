import type { ProfileFetchResult } from "@linky-fit/linkstr";
import * as Links from "@linky-fit/linkstr-react";
import type { KeyValueStorage } from "@linky-fit/linksync/evolu";
import * as LCon from "@linky-fit/linky-core/lib/contacts";
import { useTranslation } from "@linky-fit/linky-core/react/misc";
import { useUpdateMyProfile } from "@linky-fit/linky-core/react/profile";
import { myProfileMetadataAtom } from "@linky-fit/linky-core/state/contacts";
import * as SS from "@linky-fit/linky-core/state/session";
import { getBestNostrName } from "@linky-fit/linky-core/utils";
import * as UI from "@linky-fit/ui";
import { Cause, Exit, Option } from "effect";
import * as R from "react";
import { usePickFiles } from "../files/usePickFiles";
import * as PF from "../platform/files";
import type { StagedFile } from "../platform/platformShared";

type PendingCrop = { readonly file: StagedFile; width: number; height: number };

export const useAvatarPhoto = ({
  onSelected,
  onError,
}: {
  readonly onSelected: (dataUrl: string) => void;
  readonly onError: (error: unknown) => void;
}): { readonly pick: () => void; readonly ui: R.ReactNode } => {
  const { t } = useTranslation();
  const [pending, setPending] = R.useState<PendingCrop | null>(null);
  const [center, setCenter] = R.useState<UI.ImageCropCenter>({ x: 0, y: 0 });
  const [zoom, setZoom] = R.useState(1);
  const [saving, setSaving] = R.useState(false);
  const close = R.useCallback(() => {
    setPending((cur) => {
      if (cur) PF.releaseStagedFile(cur.file);
      return null;
    });
    setSaving(false);
  }, []);
  const take = R.useCallback(
    async (file: StagedFile) => {
      try {
        if (!file.type.startsWith("image/"))
          throw new Error("Unsupported file");
        const { width, height } = await PF.decodeStagedImage(file);
        if (width === height) {
          onSelected(await PF.squareAvatarDataUrl(file, { width, height }));
          return PF.releaseStagedFile(file);
        }
        setCenter({ x: width / 2, y: height / 2 });
        setZoom(1);
        setPending({ file, width, height });
      } catch (error) {
        PF.releaseStagedFile(file);
        onError(error);
      }
    },
    [onError, onSelected],
  );
  const onPick = R.useCallback(
    (files: ReadonlyArray<StagedFile>) => {
      if (files[0]) void take(files[0]);
    },
    [take],
  );
  const picker = usePickFiles(
    { title: t("profileUploadPhoto"), multiple: false, accept: "images" },
    onPick,
  );
  const saveCrop = async () => {
    if (!pending || saving) return;
    setSaving(true);
    try {
      const crop = { centerX: center.x, centerY: center.y, zoom };
      onSelected(await PF.squareAvatarDataUrl(pending.file, pending, crop));
      close();
    } catch (error) {
      setSaving(false);
      onError(error);
    }
  };
  const onZoom = (z: number) => {
    if (!pending) return;
    setZoom(z);
    const half = Math.min(pending.width, pending.height) / z / 2;
    const clamp = (v: number, max: number) =>
      Math.min(max - half, Math.max(half, v));
    setCenter((c) => ({
      x: clamp(c.x, pending.width),
      y: clamp(c.y, pending.height),
    }));
  };
  return {
    pick: picker.pick,
    ui: (
      <>
        {picker.sheet}
        <UI.Dialog
          open={pending !== null}
          onOpenChange={(o) => !o && close()}
          title={t("avatarCropTitle")}
          description={t("avatarCropHelp")}
          actions={
            <UI.Row gap="$sm">
              <UI.Button
                flex={1}
                loading={saving}
                onPress={() => void saveCrop()}
              >
                {t("avatarCropConfirm")}
              </UI.Button>
              <UI.Button
                flex={1}
                variant="secondary"
                disabled={saving}
                onPress={close}
              >
                {t("cancel")}
              </UI.Button>
            </UI.Row>
          }
        >
          {pending?.file.previewUri ? (
            <>
              <UI.ImageCropPreview
                uri={pending.file.previewUri}
                accessibilityLabel={t("avatarCropTitle")}
                imageWidth={pending.width}
                imageHeight={pending.height}
                center={center}
                zoom={zoom}
                onCenterChange={setCenter}
                disabled={saving}
              />
              <UI.SliderField
                label={t("avatarCropZoom")}
                value={zoom}
                min={1}
                max={3}
                step={0.01}
                disabled={saving}
                onValueChange={onZoom}
              />
            </>
          ) : null}
        </UI.Dialog>
      </>
    ),
  };
};

const cacheNewer = (
  kv: KeyValueStorage,
  npub: string,
  fetched: ProfileFetchResult,
) => {
  const { profile: p, status: raw } = fetched;
  const st = raw ?? { content: "", updatedAt: 0 };
  if (p && p.updatedAt > (LCon.loadCachedProfile(kv, npub)?.updatedAt ?? -1))
    LCon.saveCachedProfile(kv, npub, p.metadata, p.updatedAt);
  if (st.updatedAt > (LCon.loadCachedStatus(kv, npub)?.updatedAt ?? -1))
    LCon.saveCachedStatus(kv, npub, st.content, st.updatedAt);
};

export type OwnProfileRead = "reading" | "read" | "failed";
export const useOwnProfileRead = (): {
  read: OwnProfileRead;
  retry: () => void;
} => {
  const { kv } = Links.useAtomValue(SS.platformAtom);
  const npub = Links.useAtomValue(SS.currentNpubAtom);
  const pubkey = Links.useAtomValue(SS.currentPubkeyAtom);
  const { fetchProfile } = Links.useLinkstrCommands();
  const linkstrConfig = Links.useAtomValue(Links.linkstrConfigAtom);
  const setMyProfileMetadata = Links.useAtomSet(myProfileMetadataAtom);
  const updateMyProfile = useUpdateMyProfile();
  const [attempt, setAttempt] = R.useState(0);
  const [outcome, setOutcome] = R.useState<{
    npub: string;
    read: OwnProfileRead;
  } | null>(null);
  R.useEffect(() => {
    if (!npub || !pubkey) return;
    let cancelled = false;
    void fetchProfile(pubkey, { requireStatusAnswer: true }).then((exit) => {
      if (cancelled) return;
      if (
        Exit.isFailure(exit) &&
        Option.exists(
          Cause.findErrorOption(exit.cause),
          (e) => e instanceof Links.LinkstrNotConfigured,
        )
      )
        return;
      if (Exit.isSuccess(exit)) cacheNewer(kv, npub, exit.value);
      const profile = LCon.loadCachedProfile(kv, npub);
      const status = LCon.loadCachedStatus(kv, npub);
      if (Exit.isFailure(exit) && !(profile && status))
        return setOutcome((prev) =>
          prev?.npub === npub && prev.read === "read"
            ? prev
            : { npub, read: "failed" },
        );
      if (profile) {
        const m = profile.metadata;
        const name = getBestNostrName(m);
        const ln = (m.lud16 ?? "").trim() || (m.lud06 ?? "").trim();
        setMyProfileMetadata(m);
        updateMyProfile({
          ...(name ? { name } : {}),
          lnAddress: ln || null,
          picture: LCon.getProfilePictureUrl(m),
        });
      }
      if (status) updateMyProfile({ status: status.content || null });
      setOutcome({ npub, read: "read" });
    });
    return () => {
      cancelled = true;
    };
  }, [
    attempt,
    fetchProfile,
    kv,
    linkstrConfig,
    npub,
    pubkey,
    setMyProfileMetadata,
    updateMyProfile,
  ]);
  const retry = R.useCallback(() => {
    setOutcome(null);
    setAttempt((c) => c + 1);
  }, []);
  return { read: outcome?.npub === npub ? outcome.read : "reading", retry };
};
