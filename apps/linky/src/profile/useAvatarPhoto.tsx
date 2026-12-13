import type { ProfileFetchResult } from "@linky-fit/linkstr";
import {
  linkstrConfigAtom,
  LinkstrNotConfigured,
  useAtomSet,
  useAtomValue,
  useLinkstrCommands,
} from "@linky-fit/linkstr-react";
import type { KeyValueStorage } from "@linky-fit/linksync/evolu";
import {
  getProfilePictureUrl,
  loadCachedProfile,
  loadCachedStatus,
  saveCachedProfile,
  saveCachedStatus,
} from "@linky-fit/linky-core/lib/profileCache";
import { useUpdateMyProfile } from "@linky-fit/linky-core/react/profile/useProfileEditor";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { myProfileMetadataAtom } from "@linky-fit/linky-core/state/contacts/profiles";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import {
  currentNpubAtom,
  currentPubkeyAtom,
} from "@linky-fit/linky-core/state/session/session";
import { getBestNostrName } from "@linky-fit/linky-core/utils/formatting";
import {
  Button,
  Dialog,
  ImageCropPreview,
  Row,
  SliderField,
  type ImageCropCenter,
} from "@linky-fit/ui";
import { Cause, Exit, Option } from "effect";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { usePickFiles } from "../files/usePickFiles";
import { releaseStagedFile } from "../platform/pickedFiles";
import type { StagedFile } from "../platform/stagedFile";
import {
  decodeStagedImage,
  squareAvatarDataUrl,
} from "../platform/stagedImage";

export const useAvatarPhoto = ({
  onSelected,
  onError,
}: {
  readonly onSelected: (dataUrl: string) => void;
  readonly onError: (error: unknown) => void;
}): { readonly pick: () => void; readonly ui: ReactNode } => {
  const { t } = useTranslation();
  const [pending, setPending] = useState<{
    readonly file: StagedFile;
    readonly width: number;
    readonly height: number;
  } | null>(null);
  const [center, setCenter] = useState<ImageCropCenter>({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [saving, setSaving] = useState(false);

  const close = useCallback(() => {
    setPending((cur) => {
      if (cur) releaseStagedFile(cur.file);
      return null;
    });
    setSaving(false);
  }, []);

  const take = useCallback(
    async (file: StagedFile) => {
      try {
        if (!file.type.startsWith("image/"))
          throw new Error("Unsupported file");
        const { width, height } = await decodeStagedImage(file);
        if (width === height) {
          onSelected(await squareAvatarDataUrl(file, { width, height }));
          releaseStagedFile(file);
          return;
        }
        setCenter({ x: width / 2, y: height / 2 });
        setZoom(1);
        setPending({ file, width, height });
      } catch (error) {
        releaseStagedFile(file);
        onError(error);
      }
    },
    [onError, onSelected],
  );
  const picker = usePickFiles(
    { title: t("profileUploadPhoto"), multiple: false, accept: "images" },
    useCallback(
      (files: ReadonlyArray<StagedFile>) => {
        if (files[0]) void take(files[0]);
      },
      [take],
    ),
  );

  const saveCrop = async () => {
    if (!pending || saving) return;
    setSaving(true);
    try {
      onSelected(
        await squareAvatarDataUrl(pending.file, pending, {
          centerX: center.x,
          centerY: center.y,
          zoom,
        }),
      );
      close();
    } catch (error) {
      setSaving(false);
      onError(error);
    }
  };

  return {
    pick: picker.pick,
    ui: (
      <>
        {picker.sheet}
        <Dialog
          open={pending !== null}
          onOpenChange={(o) => {
            if (!o) close();
          }}
          title={t("avatarCropTitle")}
          description={t("avatarCropHelp")}
          actions={
            <Row gap="$sm">
              <Button flex={1} loading={saving} onPress={() => void saveCrop()}>
                {t("avatarCropConfirm")}
              </Button>
              <Button
                flex={1}
                variant="secondary"
                disabled={saving}
                onPress={close}
              >
                {t("cancel")}
              </Button>
            </Row>
          }
        >
          {pending?.file.previewUri ? (
            <>
              <ImageCropPreview
                uri={pending.file.previewUri}
                accessibilityLabel={t("avatarCropTitle")}
                imageWidth={pending.width}
                imageHeight={pending.height}
                center={center}
                zoom={zoom}
                onCenterChange={setCenter}
                disabled={saving}
              />
              <SliderField
                label={t("avatarCropZoom")}
                value={zoom}
                min={1}
                max={3}
                step={0.01}
                disabled={saving}
                onValueChange={(z) => {
                  setZoom(z);
                  setCenter((cur) => {
                    const half =
                      Math.min(pending.width, pending.height) / z / 2;
                    return {
                      x: Math.min(pending.width - half, Math.max(half, cur.x)),
                      y: Math.min(pending.height - half, Math.max(half, cur.y)),
                    };
                  });
                }}
              />
            </>
          ) : null}
        </Dialog>
      </>
    ),
  };
};

const cacheNewer = (
  kv: KeyValueStorage,
  npub: string,
  fetched: ProfileFetchResult,
) => {
  const status = fetched.status ?? { content: "", updatedAt: 0 };
  if (
    fetched.profile &&
    fetched.profile.updatedAt > (loadCachedProfile(kv, npub)?.updatedAt ?? -1)
  )
    saveCachedProfile(
      kv,
      npub,
      fetched.profile.metadata,
      fetched.profile.updatedAt,
    );
  if (status.updatedAt > (loadCachedStatus(kv, npub)?.updatedAt ?? -1))
    saveCachedStatus(kv, npub, status.content, status.updatedAt);
};

export type OwnProfileRead = "reading" | "read" | "failed";

export const useOwnProfileRead = (): {
  read: OwnProfileRead;
  retry: () => void;
} => {
  const { kv } = useAtomValue(platformAtom);
  const npub = useAtomValue(currentNpubAtom);
  const pubkey = useAtomValue(currentPubkeyAtom);
  const { fetchProfile } = useLinkstrCommands();
  const linkstrConfig = useAtomValue(linkstrConfigAtom);
  const setMyProfileMetadata = useAtomSet(myProfileMetadataAtom);
  const updateMyProfile = useUpdateMyProfile();
  const [attempt, setAttempt] = useState(0);
  const [outcome, setOutcome] = useState<{
    npub: string;
    read: OwnProfileRead;
  } | null>(null);

  useEffect(() => {
    if (!npub || !pubkey) return;
    let cancelled = false;
    void fetchProfile(pubkey, { requireStatusAnswer: true }).then((exit) => {
      if (cancelled) return;
      if (
        Exit.isFailure(exit) &&
        Option.exists(
          Cause.findErrorOption(exit.cause),
          (e) => e instanceof LinkstrNotConfigured,
        )
      )
        return;
      if (Exit.isSuccess(exit)) cacheNewer(kv, npub, exit.value);
      const profile = loadCachedProfile(kv, npub);
      const status = loadCachedStatus(kv, npub);
      if (Exit.isFailure(exit) && !(profile && status)) {
        setOutcome((prev) =>
          prev?.npub === npub && prev.read === "read"
            ? prev
            : { npub, read: "failed" },
        );
        return;
      }
      if (profile) {
        const name = getBestNostrName(profile.metadata);
        const lnAddress =
          (profile.metadata.lud16 ?? "").trim() ||
          (profile.metadata.lud06 ?? "").trim();
        setMyProfileMetadata(profile.metadata);
        updateMyProfile({
          ...(name ? { name } : {}),
          lnAddress: lnAddress || null,
          picture: getProfilePictureUrl(profile.metadata),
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

  const retry = useCallback(() => {
    setOutcome(null);
    setAttempt((c) => c + 1);
  }, []);
  return { read: outcome?.npub === npub ? outcome.read : "reading", retry };
};
