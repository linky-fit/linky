import { makePrivateFileUpload } from "@linky-fit/linky-core/lib/privateImageUpload";
import { makeProfilePictureUpload } from "@linky-fit/linky-core/lib/profilePicture";
import { blossomServer } from "../platform/config";
import { decodeStagedImage } from "../platform/stagedImage";
import type { StagedFile } from "../platform/stagedFile";

/** Encrypts and uploads a picked file: an image re-encoded as a JPEG of at most 1280 px and 2 MB, a PDF of at most 2 MB as it is. */
export const uploadStagedFile = makePrivateFileUpload<StagedFile>({
  decodeImage: decodeStagedImage,
  blossom: blossomServer,
});

/** Uploads a profile photo, a JPEG `data:` URL, as the public picture. */
export const uploadProfilePicture = makeProfilePictureUpload(blossomServer);
