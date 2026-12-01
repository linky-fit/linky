import { makePrivateFileUpload } from "@linky-fit/linky-core/lib/privateImageUpload";
import { decodeImageInBrowser } from "@linky-fit/linky/platform/jpegImage.web";
import {
  BLOSSOM_SERVER_URL,
  getBlossomUploadProxyUrl,
} from "../../utils/blossomUploadProxy";

/** Encrypts and uploads a picked file, an image re-encoded on a canvas. */
export const uploadPrivateImage = makePrivateFileUpload<File>({
  decodeImage: decodeImageInBrowser,
  blossom: { url: BLOSSOM_SERVER_URL, proxyUrl: getBlossomUploadProxyUrl },
});
