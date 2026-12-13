import { decodeNsec } from "@linky-fit/linkstr";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { reportAppLog } from "../inspector/appLog";
import { decodeBase64Url } from "../utils/base64";
import { isHttpUrl } from "../utils/validation";
import { putBlossomBlob, type BlossomServer } from "./privateImageUpload";
export const makeProfilePictureUpload =
  (blossom: BlossomServer) =>
  async (picture: string, nsec: string): Promise<string> => {
    const val = picture.trim();
    if (!val || isHttpUrl(val)) return val;
    const m = /^data:(image\/(?:jpeg|png|webp|gif));base64,(.+)$/.exec(val);
    const bytes = m ? decodeBase64Url(m[2]!) : null;
    if (!m || !bytes?.byteLength) throw new Error("profile-picture-invalid");
    const secretKey = decodeNsec(nsec);
    if (!secretKey) throw new Error("profile-picture-auth-failed");
    const hash = bytesToHex(sha256(bytes));
    const links = { blob: hash };
    const log = (tag: string, summary: string, payload: unknown) =>
      reportAppLog({ tag, summary, links, payload });
    log("profile.pictureUploadStarted", "Uploading public profile photo", {
      size: bytes.byteLength,
    });
    try {
      const { url } = await putBlossomBlob({
        blossom,
        body: new Uint8Array(bytes).buffer,
        contentType: m[1]!,
        directHeaders: { "X-SHA-256": hash },
        hash,
        proxyHeaders: {
          "Content-Type": "application/octet-stream",
          "X-Blob-Type": m[1]!,
        },
        secretKey,
      });
      if (!url.startsWith("https://") || !isHttpUrl(url))
        throw new Error("upload-invalid-url");
      log("profile.pictureUploaded", "Public profile photo uploaded", { url });
      return url;
    } catch (e) {
      log(
        "profile.pictureUploadFailed",
        "Public profile photo upload failed",
        {},
      );
      throw e;
    }
  };
