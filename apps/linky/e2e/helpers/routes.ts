import { expect, type Page } from "@playwright/test";

/**
 * A route is written as a legacy `#` link without `#`, its segments
 * URI-encoded: `chat/abc`, `advanced/mint/https%3A%2F%2Fmint`. The app opens
 * it as the path `/chat/<SaltedId>`: its legacy redirect salts each value of
 * the old hash with the device's salt. Command fragments (`#add/…`,
 * `#linkauth…`, tokens) are not routes.
 */

/** A URL that loads the app on `route`; the app redirects the legacy hash to its path. */
export const routeUrl = (route: string): string => `/#${route}`;

/** The path the page shows, without its leading slash. */
export const routeOf = (page: Page): string =>
  new URL(page.url()).pathname.slice(1);

/**
 * Calls one of the app's e2e hooks that returns text, a number or
 * nothing; null while the page has not installed it or is navigating, so
 * a poll retries.
 */
const callHook = (
  page: Page,
  name: string,
  arg?: string,
): Promise<string | number | null> =>
  page
    .evaluate(
      ({ name, arg }) => {
        const hooks: unknown = Reflect.get(window, "__linkyE2E");
        const hook: unknown =
          typeof hooks === "object" && hooks !== null
            ? Reflect.get(hooks, name)
            : null;
        if (typeof hook !== "function") return null;
        const result: unknown = Reflect.apply(hook, hooks, [arg]);
        return typeof result === "string" || typeof result === "number"
          ? result
          : null;
      },
      { name, arg },
    )
    .catch(() => null);

/** The app's path for `route`, salted as the page's device salts it, without its leading slash. */
export const expoRoutePath = async (
  page: Page,
  route: string,
): Promise<string> => {
  let path: string | number | null = null;
  await expect
    .poll(async () => {
      path = await callHook(page, "routePath", route);
      return typeof path === "string";
    })
    .toBe(true);
  return String(path);
};

/** Loads the app on `route`. */
export const gotoRoute = async (page: Page, route: string): Promise<void> => {
  await page.goto(routeUrl(route));
};

/**
 * Opens `route` in the running app as an in-app link does: the app pushes the
 * path through its e2e hook, so it does not reload and in-memory state
 * survives.
 */
export const openRoute = async (page: Page, route: string): Promise<void> => {
  if (page.url() === "about:blank") {
    await gotoRoute(page, route);
    return;
  }
  await expect
    .poll(async () => Number(await callHook(page, "shellMounts")))
    .toBeGreaterThan(0);
  await callHook(page, "navigate", route);
  await expectRoute(page, route);
};

/** Waits until the page shows `route`, its path salted as the device salts it. */
export const expectRoute = async (page: Page, route: string): Promise<void> => {
  await expect
    .poll(async () => {
      const expected = await callHook(page, "routePath", route);
      if (typeof expected !== "string") return `#${route} opens no path`;
      const shown = routeOf(page);
      return shown === expected ? route : `${shown}, not ${expected}`;
    })
    .toBe(route);
};
