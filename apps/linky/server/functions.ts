import blossomUpload from "../api/blossom-upload";
import linkPreview from "../api/link-preview";
import lnurlp from "../api/lnurlp";
import type { VercelHandler } from "./vercelFunction";

/** Every function of `api/`, by its route under `/api/`. */
export const apiFunctions: Readonly<Record<string, VercelHandler>> = {
  "blossom-upload": blossomUpload,
  "link-preview": linkPreview,
  lnurlp,
};
