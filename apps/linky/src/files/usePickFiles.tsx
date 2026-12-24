import { useSetStatus } from "@linky-fit/linky-core/react/shell";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import type { IconName } from "@linky-fit/ui";
import { ListRow, Sheet } from "@linky-fit/ui";
import { useCallback, useState, type ReactNode } from "react";
import { Platform } from "react-native";
import { openSettings } from "../platform/openSettings";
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

/**
 * Picking files: the web opens its file input at once; a phone first asks
 * where from, and asks for the camera only when the user chose it. A denied
 * camera says where to allow it and leaves the other sources usable.
 */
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
  const [chooser, setChooser] = useState<"closed" | "open" | "cameraDenied">(
    "closed",
  );
  const pickFrom = useCallback(
    (source: PickSource) => {
      setChooser("closed");
      void pickFiles({ source, multiple, accept }).then(
        (result) => {
          if (result._tag === "CameraDenied") {
            if (Platform.OS === "ios") setChooser("cameraDenied");
            else setStatus(t("scanPermissionDeniedAndroid"));
          } else if (result.files.length > 0) onPicked(result.files);
        },
        () => setStatus(t("scanCameraError")),
      );
    },
    [accept, multiple, onPicked, setStatus, t],
  );
  const pick = useCallback(() => {
    if (pickSources.length > 1) setChooser("open");
    else pickFrom(pickSources[0] ?? "files");
  }, [pickFrom]);
  const sheet =
    pickSources.length === 1 ? null : (
      <Sheet
        open={chooser !== "closed"}
        onOpenChange={(open) => setChooser(open ? "open" : "closed")}
        title={title}
      >
        {pickSources.map((source) =>
          source === "camera" && chooser === "cameraDenied" ? (
            <ListRow
              key={source}
              icon="Camera"
              title={t("settings")}
              description={t("scanPermissionDeniedIos")}
              onPress={() => {
                setChooser("closed");
                openSettings();
              }}
            />
          ) : (
            <ListRow
              key={source}
              icon={SOURCE_ROWS[source].icon}
              title={t(SOURCE_ROWS[source].label)}
              testID={`pick-source-${source}`}
              chevron={false}
              onPress={() => pickFrom(source)}
            />
          ),
        )}
      </Sheet>
    );
  return { pick, sheet };
};
