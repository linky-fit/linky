/** Fills a translation's `{name}` placeholders. */
export const formatTemplate = (
  template: string,
  vars: Record<string, string>,
): string =>
  template.replace(/\{(\w+)\}/g, (_match, key: string) => vars[key] ?? "");
