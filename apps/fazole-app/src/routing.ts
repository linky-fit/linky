export const sections = ["terminal", "history", "wallet", "settings"] as const;
export type Section = (typeof sections)[number];
const flows = ["welcome", "setup", "restore", "restoring"] as const;
export const supportRoute = "support";
export type Route =
  | Section
  | (typeof flows)[number]
  | `pay/${string}`
  | "support";
export type AccountState =
  | "signedOut"
  | "opening"
  | "syncing"
  | "noShop"
  | "ready";
const has = <T extends string>(l: readonly T[], v: string): v is T =>
  l.some((x) => x === v);
const isPay = (v: string): v is `pay/${string}` => /^pay\/[\w-]+$/u.test(v);
export const isSection = (r: Route): r is Section => has(sections, r);
export const parseRoute = (hash: string): Route => {
  const n = hash.replace(/^#\/?/u, "");
  return has(sections, n) || has(flows, n) || isPay(n) || n === "support"
    ? n
    : "welcome";
};
export const routeHash = (r: Route) => `#${r}`;
export const paymentRoute = (id: string): `pay/${string}` => `pay/${id}`;
export const paymentIdOf = (r: Route) => (isPay(r) ? r.slice(4) : null);
export const resolveRoute = (r: Route, s: AccountState): Route => {
  if (s === "opening") return r;
  if (s === "noShop") return "setup";
  if (s === "syncing") return r === "setup" ? "setup" : "restoring";
  if (s === "signedOut")
    return r === "setup" || r === "restore" ? r : "welcome";
  return r === "support" || isPay(r) || isSection(r) ? r : "terminal";
};
