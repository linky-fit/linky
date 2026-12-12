import type { Lang } from "../i18n/index";
type Locale = "en-US" | "cs-CZ";
interface Release {
  readonly version: string | null;
  readonly date: string | null;
  readonly notes: Readonly<Partial<Record<Locale, readonly string[]>>>;
}
export const parseChangelog = (markdown: string): Release[] => {
  const releases: Release[] = [];
  let notes: Partial<Record<Locale, string[]>> | null = null;
  let items: string[] | null = null;
  for (const line of markdown.split("\n")) {
    const rel = /^## \[([^\]]+)\](?:\s*-\s*(\d{4}-\d{2}-\d{2}))?/.exec(line);
    if (rel) {
      notes = {};
      items = null;
      const v = rel[1] ?? "";
      releases.push({
        version: v === "Unreleased" ? null : v,
        date: rel[2] ?? null,
        notes,
      });
      continue;
    }
    const loc = /^### (\S+)\s*$/.exec(line)?.[1];
    if (loc !== undefined && notes) {
      items = loc === "en-US" || loc === "cs-CZ" ? (notes[loc] = []) : null;
      continue;
    }
    if (!items) continue;
    if (line.startsWith("- ")) items.push(line.slice(2).trim());
    else if (/^\s+\S/.test(line) && items.length > 0)
      items[items.length - 1] = `${items[items.length - 1]} ${line.trim()}`;
  }
  return releases;
};
export const changelogNotesFor = (
  release: Release,
  lang: Lang,
): readonly string[] =>
  (lang === "cs" || lang === "sk" ? release.notes["cs-CZ"] : undefined) ??
  release.notes["en-US"] ??
  [];
