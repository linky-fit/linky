import { LinkPreview, Stack } from "@linky-fit/ui";
import React from "react";
import { useDivRef } from "../hooks/useDivRef";
import { isNativePlatform } from "../platform/runtime";
import {
  getCachedPreview,
  loadLinkPreview as loadPreview,
  type LinkPreview as LinkPreviewData,
} from "@linky-fit/linky-core/lib/linkPreview";

const HOSTED_APP_ORIGIN = "https://app.linky.fit";

const loadLinkPreview = (url: string) =>
  loadPreview(url, isNativePlatform() ? HOSTED_APP_ORIGIN : "");

interface LinkPreviewCardProps {
  url: string;
}

export function LinkPreviewCard({ url }: LinkPreviewCardProps) {
  const placeholderRef = React.useRef<HTMLDivElement | null>(null);
  const placeholderNodeRef = useDivRef(placeholderRef);
  const [shouldLoad, setShouldLoad] = React.useState(
    getCachedPreview(url) !== undefined ||
      typeof IntersectionObserver === "undefined",
  );
  const [preview, setPreview] = React.useState<LinkPreviewData | null>(
    getCachedPreview(url) ?? null,
  );

  React.useEffect(() => {
    if (shouldLoad || typeof IntersectionObserver === "undefined") return;
    const element = placeholderRef.current;
    if (!element) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        setShouldLoad(true);
        observer.disconnect();
      },
      { rootMargin: "240px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [shouldLoad]);

  React.useEffect(() => {
    if (!shouldLoad) return;
    let active = true;
    void loadLinkPreview(url).then((nextPreview) => {
      if (active) setPreview(nextPreview);
    });
    return () => {
      active = false;
    };
  }, [shouldLoad, url]);

  if (!preview) {
    return shouldLoad ? null : <Stack ref={placeholderNodeRef} aria-hidden />;
  }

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
