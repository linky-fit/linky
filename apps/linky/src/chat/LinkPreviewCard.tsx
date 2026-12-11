import {
  getCachedPreview,
  loadLinkPreview,
  type LinkPreview as LinkPreviewData,
} from "@linky-fit/linky-core/lib/linkPreview";
import { LinkPreview } from "@linky-fit/ui";
import { useEffect, useState } from "react";
import { appApiOrigin } from "../platform/config";
import { useMessageIdIn, type MessageIdSet } from "./conversationStores";

/**
 * A link's preview under its message, fetched through Linky's endpoint as
 * the Vite app fetches it, once the message was on screen.
 */
export function LinkPreviewCard({
  url,
  messageId,
  shownIds,
}: {
  readonly url: string;
  readonly messageId: string;
  readonly shownIds: MessageIdSet;
}) {
  const shown = useMessageIdIn(shownIds, messageId);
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
