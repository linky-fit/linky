import { makeProfilePictureUpload } from "@linky-fit/linky-core/lib/profilePicture";
import {
  BLOSSOM_SERVER_URL,
  getBlossomUploadProxyUrl,
} from "../../utils/blossomUploadProxy";

export const prepareProfilePicture = makeProfilePictureUpload({
  url: BLOSSOM_SERVER_URL,
  proxyUrl: getBlossomUploadProxyUrl,
});
