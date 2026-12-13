export type IdentityChangeMessageSource = "custom" | "derived";
const clampSec = (s: number) => Math.max(1, Math.trunc(s || 0));
export const buildIdentityChangeMessageContent = (args: {
  changedAtSec: number;
  source: IdentityChangeMessageSource;
}): string =>
  `[[linky:identity-change:${args.source}:${clampSec(args.changedAtSec)}]]`;
export const buildIdentityChangeMessageWrapId = (args: {
  changedAtSec: number;
  contactId: string;
  source: IdentityChangeMessageSource;
}): string =>
  `system:identity-change:${args.source}:${clampSec(args.changedAtSec)}:${args.contactId.trim()}`;
export const parseIdentityChangeMessageContent = (
  content: string,
): { changedAtSec: number; source: IdentityChangeMessageSource } | null => {
  const m = /^\[\[linky:identity-change:(custom|derived):(\d+)\]\]$/.exec(
    content.trim(),
  );
  const sec = m ? Number(m[2]) : 0;
  return m && Number.isFinite(sec) && sec > 0
    ? {
        changedAtSec: Math.trunc(sec),
        source: m[1] === "custom" ? "custom" : "derived",
      }
    : null;
};
export const isIdentityChangeMessageContent = (content: string): boolean =>
  parseIdentityChangeMessageContent(content) !== null;
