import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import type { ImageCropCenter } from "@linky-fit/ui";
import {
  Button,
  Dialog,
  ImageCropPreview,
  Row,
  SliderField,
} from "@linky-fit/ui";
import { useCallback, useState, type ReactNode } from "react";
import { usePickFiles } from "../files/usePickFiles";
import { releaseStagedFile } from "../platform/pickedFiles";
import type { StagedFile } from "../platform/stagedFile";
import {
  decodeStagedImage,
  squareAvatarDataUrl,
} from "../platform/stagedImage";

interface PendingPhoto {
  readonly file: StagedFile;
  readonly width: number;
  readonly height: number;
}

/**
 * Picking a profile photo and cropping it to the 512 px square avatar, as
 * the Vite app does: a square photo is taken whole, any other is cropped by
 * dragging and zooming first.
 */
export const useAvatarPhoto = ({
  onSelected,
  onError,
}: {
  readonly onSelected: (dataUrl: string) => void;
  readonly onError: (error: unknown) => void;
}): { readonly pick: () => void; readonly ui: ReactNode } => {
  const { t } = useTranslation();
  const [pending, setPending] = useState<PendingPhoto | null>(null);
  const [center, setCenter] = useState<ImageCropCenter>({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [saving, setSaving] = useState(false);

  const close = useCallback(() => {
    setPending((current) => {
      if (current) releaseStagedFile(current.file);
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
        const [file] = files;
        if (file) void take(file);
      },
      [take],
    ),
  );

  const constrain = (next: ImageCropCenter, nextZoom: number) => {
    if (!pending) return next;
    const half = Math.min(pending.width, pending.height) / nextZoom / 2;
    return {
      x: Math.min(pending.width - half, Math.max(half, next.x)),
      y: Math.min(pending.height - half, Math.max(half, next.y)),
    };
  };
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
          onOpenChange={(open) => {
            if (!open) close();
          }}
          title={t("avatarCropTitle")}
          description={t("avatarCropHelp")}
          actions={
            <Row flexWrap="wrap" gap="$sm">
              <Button
                flexGrow={1}
                loading={saving}
                onPress={() => void saveCrop()}
              >
                {t("avatarCropConfirm")}
              </Button>
              <Button
                flexGrow={1}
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
                onValueChange={(nextZoom) => {
                  setZoom(nextZoom);
                  setCenter((current) => constrain(current, nextZoom));
                }}
              />
            </>
          ) : null}
        </Dialog>
      </>
    ),
  };
};
