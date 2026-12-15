import { useState } from "react";

export function useMintPicker(initial = "") {
  const [query, setQuery] = useState(initial);
  const [preview, setPreview] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(!!initial);
  return {
    mintUrl: preview ?? query,
    selected: preview !== null || expanded,
    choose: setPreview,
    backToList: preview === null ? undefined : () => setPreview(null),
    edit: (text: string) => {
      setExpanded(!query && !preview && /^https?:\/\//i.test(text.trim()));
      setPreview(null);
      setQuery(text);
    },
    expand: () => setExpanded(true),
  };
}
