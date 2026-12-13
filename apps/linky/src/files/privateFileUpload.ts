import { makePrivateFileUpload } from "@linky-fit/linky-core/lib/privateImageUpload";
import { makeProfilePictureUpload } from "@linky-fit/linky-core/lib/profilePicture";
import { blossomServer } from "../platform/config";
import { decodeStagedImage } from "../platform/stagedImage";
import type { StagedFile } from "../platform/stagedFile";

export const uploadStagedFile = makePrivateFileUpload<StagedFile>({
  decodeImage: decodeStagedImage,
  blossom: blossomServer,
});

export const uploadProfilePicture = makeProfilePictureUpload(blossomServer);
