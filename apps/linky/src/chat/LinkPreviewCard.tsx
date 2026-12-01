import {
  getCachedPreview,
  loadLinkPreview,
  type LinkPreview as LinkPreviewData,
} from "@linky-fit/linky-core/lib/linkPreview";
import { LinkPreview } from "@linky-fit/ui";
import { useEffect, useState } from "react";
import { appApiOrigin } from "../platform/config";

/**
 * A link's preview under its message, fetched through Linky's endpoint as
 * the Vite app fetches it, once the message was on screen.
 */
export function LinkPreviewCard({
  url,
  shown,
}: {
  readonly url: string;
  readonly shown: boolean;
}) {
  const [preview, setPreview] = useState<LinkPreviewData | null>(
    () => getCachedPreview(url) ?? null,
  );
  const load = shown || getCachedPreview(url) !== undefined;
  useEffect(() => {
    if (!load) return;
    let active = true;
    void loadLinkPreview(url, appApiOrigin).then((next) => {
      if (active) setPreview(next);
    });
    return () => {
      active = false;
    };
  }, [load, url]);
  if (!preview) return null;
  return (
    <LinkPreview
      href={preview.url}
      site={preview.siteName}
      title={preview.title}
      description={preview.description ?? undefined}
      imageUri={preview.imageUrl ?? undefined}
      faviconUri={preview.faviconUrl ?? undefined}
    />
  );
}
