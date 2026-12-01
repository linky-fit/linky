const PDF_FILE_TYPE = "application/pdf";
const EXTENSION_BY_IMAGE_TYPE: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  [PDF_FILE_TYPE]: "pdf",
};
const MAX_EXPORT_FILE_NAME_LENGTH = 120;

// The peer chose the file name, so it is reduced to a plain basename and
// always ends with the extension of the blob's actual type.
export const sanitizeExportFileName = (
  fileName: string,
  extension: string,
): string | null => {
  const baseName = fileName
    .split(/[\\/]/)
    .pop()
    ?.replace(/[<>:"|?*]/g, "")
    .replace(/\p{Cc}/gu, "")
    .trim()
    .replace(/^\.+/, "");
  if (!baseName) return null;
  const suffix = `.${extension}`;
  const stem = baseName.toLowerCase().endsWith(suffix)
    ? baseName.slice(0, -suffix.length)
    : baseName.replace(/\.[^.]*$/, "");
  const trimmedStem = stem.slice(
    0,
    MAX_EXPORT_FILE_NAME_LENGTH - suffix.length,
  );
  return trimmedStem ? `${trimmedStem}${suffix}` : null;
};

/** The name a saved or shared attachment of `type` gets: the sender's name made safe, or a generic one. */
export const privateFileExportName = (
  type: string,
  fileName?: string,
): string => {
  const extension = EXTENSION_BY_IMAGE_TYPE[type] ?? "jpg";
  const baseName = type === PDF_FILE_TYPE ? "linky-document" : "linky-image";
  const safeName =
    fileName !== undefined ? sanitizeExportFileName(fileName, extension) : null;
  return safeName ?? `${baseName}.${extension}`;
};
