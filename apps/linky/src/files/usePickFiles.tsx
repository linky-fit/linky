import { useSetStatus } from "@linky-fit/linky-core/react/shell";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import type { IconName } from "@linky-fit/ui";
import { ListRow, Sheet } from "@linky-fit/ui";
import { useCallback, useState, type ReactNode } from "react";
import { Platform } from "react-native";
import { pickFiles, pickSources } from "../platform/pickedFiles";
import type {
  PickOptions,
  PickSource,
  StagedFile,
} from "../platform/stagedFile";

const SOURCE_ROWS: Record<
  PickSource,
  {
    readonly icon: IconName;
    readonly label: "scanGallery" | "pickSourceCamera" | "pickSourceFiles";
  }
> = {
  library: { icon: "Images", label: "scanGallery" },
  camera: { icon: "Camera", label: "pickSourceCamera" },
  files: { icon: "FileText", label: "pickSourceFiles" },
};

export const usePickFiles = (
  {
    title,
    multiple,
    accept,
  }: Omit<PickOptions, "source"> & { readonly title: string },
  onPicked: (files: ReadonlyArray<StagedFile>) => void,
): { readonly pick: () => void; readonly sheet: ReactNode } => {
  const { t } = useTranslation();
  const setStatus = useSetStatus();
  const [choosing, setChoosing] = useState(false);
  const pickFrom = useCallback(
    (source: PickSource) => {
      setChoosing(false);
      void pickFiles({ source, multiple, accept }).then(
        (res) => {
          if (res._tag === "CameraDenied")
            setStatus(
              t(
                Platform.OS === "ios"
                  ? "scanPermissionDeniedIos"
                  : "scanPermissionDeniedAndroid",
              ),
            );
          else if (res.files.length > 0) onPicked(res.files);
        },
        () => setStatus(t("scanCameraError")),
      );
    },
    [accept, multiple, onPicked, setStatus, t],
  );
  const pick = useCallback(() => {
    if (pickSources.length > 1) setChoosing(true);
    else pickFrom(pickSources[0] ?? "files");
  }, [pickFrom]);
  const sheet =
    pickSources.length === 1 ? null : (
      <Sheet open={choosing} onOpenChange={setChoosing} title={title}>
        {pickSources.map((s) => (
          <ListRow
            key={s}
            icon={SOURCE_ROWS[s].icon}
            title={t(SOURCE_ROWS[s].label)}
            testID={`pick-source-${s}`}
            chevron={false}
            onPress={() => pickFrom(s)}
          />
        ))}
      </Sheet>
    );
  return { pick, sheet };
};
