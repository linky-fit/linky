import * as LC from "@linky-fit/linky-core/lib/chat";
import { makeProfilePictureUpload } from "@linky-fit/linky-core/lib/contacts";
import * as RM from "@linky-fit/linky-core/react/misc";
import * as UI from "@linky-fit/ui";
import * as R from "react";
import { Platform } from "react-native";
import { blossomServer } from "../platform/config";
import * as Files from "../platform/files";
import type * as PSh from "../platform/platformShared";

export const uploadStagedFile = LC.makePrivateFileUpload<PSh.StagedFile>({
  decodeImage: Files.decodeStagedImage,
  blossom: blossomServer,
});
export const uploadProfilePicture = makeProfilePictureUpload(blossomServer);

const SOURCE_ROWS: Record<
  PSh.PickSource,
  readonly [UI.IconName, "scanGallery" | "pickSourceCamera" | "pickSourceFiles"]
> = {
  library: ["Images", "scanGallery"],
  camera: ["Camera", "pickSourceCamera"],
  files: ["FileText", "pickSourceFiles"],
};

export const usePickFiles = (
  {
    title,
    multiple,
    accept,
  }: Omit<PSh.PickOptions, "source"> & { title: string },
  onPicked: (files: ReadonlyArray<PSh.StagedFile>) => void,
): { readonly pick: () => void; readonly sheet: R.ReactNode } => {
  const { t } = RM.useTranslation();
  const setStatus = RM.useSetStatus();
  const [choosing, setChoosing] = R.useState(false);
  const pickFrom = R.useCallback(
    (source: PSh.PickSource) => {
      setChoosing(false);
      void Files.pickFiles({ source, multiple, accept }).then(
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
  const pick = R.useCallback(() => {
    if (Files.pickSources.length > 1) setChoosing(true);
    else pickFrom(Files.pickSources[0] ?? "files");
  }, [pickFrom]);
  const sheet =
    Files.pickSources.length === 1
      ? null
      : R.createElement(
          UI.Sheet,
          { open: choosing, onOpenChange: setChoosing, title },
          Files.pickSources.map((s) =>
            R.createElement(UI.ListRow, {
              key: s,
              icon: SOURCE_ROWS[s][0],
              title: t(SOURCE_ROWS[s][1]),
              testID: `pick-source-${s}`,
              chevron: false,
              onPress: () => pickFrom(s),
            }),
          ),
        );
  return { pick, sheet };
};
