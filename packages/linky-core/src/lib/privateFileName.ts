const EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
};

export const sanitizeExportFileName = (
  fileName: string,
  extension: string,
): string | null => {
  const base = fileName
    .split(/[\\/]/)
    .pop()
    ?.replace(/[<>:"|?*]/g, "")
    .replace(/\p{Cc}/gu, "")
    .trim()
    .replace(/^\.+/, "");
  if (!base) return null;
  const suffix = `.${extension}`;
  const stem = (
    base.toLowerCase().endsWith(suffix)
      ? base.slice(0, -suffix.length)
      : base.replace(/\.[^.]*$/, "")
  ).slice(0, 120 - suffix.length);
  return stem ? `${stem}${suffix}` : null;
};

export const privateFileExportName = (
  type: string,
  fileName?: string,
): string => {
  const ext = EXT[type] ?? "jpg";
  const safe =
    fileName !== undefined ? sanitizeExportFileName(fileName, ext) : null;
  return (
    safe ??
    `${type === "application/pdf" ? "linky-document" : "linky-image"}.${ext}`
  );
};
