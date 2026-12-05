import { expect, test, type Page } from "@playwright/test";

/**
 * A route is written as the Vite app's hash without `#`, its segments
 * URI-encoded: `chat/abc`, `advanced/mint/https%3A%2F%2Fmint`. The Vite app
 * opens it as `/#chat/abc`, the Expo app (project `expo`) as the path
 * `/chat/<SaltedId>`: its legacy redirect salts each value of the old hash
 * with the device's salt. Command fragments (`#add/…`, `#linkauth…`, tokens)
 * are not routes.
 */
const pathRouting = (): boolean => test.info().project.name === "expo";

/** Whether the test runs against the Expo web build, for helpers whose screens differ between the apps. */
export const onExpoBuild = pathRouting;

/** A URL that loads the app on `route`; the Expo app redirects the old hash to its path. */
export const routeUrl = (route: string): string => `/#${route}`;

/** The route the page shows: the Vite app's hash, or the Expo app's path, each without its leading character. */
export const routeOf = (page: Page): string => {
  const url = new URL(page.url());
  return pathRouting() ? url.pathname.slice(1) : url.hash.slice(1);
};

/**
 * Calls one of the Expo build's e2e hooks that returns text, a number or
 * nothing; null while the page has not installed it or is navigating, so
 * a poll retries.
 */
const callExpoHook = (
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

/** The Expo app's path for `route`, salted as the page's device salts it, without its leading slash. */
export const expoRoutePath = async (
  page: Page,
  route: string,
): Promise<string> => {
  let path: string | number | null = null;
  await expect
    .poll(async () => {
      path = await callExpoHook(page, "routePath", route);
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
 * Opens `route` in the running app as an in-app link does: the Vite app
 * follows the hash change, the Expo app pushes the path through its e2e hook,
 * so neither reloads and in-memory state survives.
 */
export const openRoute = async (page: Page, route: string): Promise<void> => {
  if (!pathRouting() || page.url() === "about:blank") {
    await gotoRoute(page, route);
    return;
  }
  await expect
    .poll(async () => Number(await callExpoHook(page, "shellMounts")))
    .toBeGreaterThan(0);
  await callExpoHook(page, "navigate", route);
  await expectRoute(page, route);
};

/** Waits until the page shows `route`; on the Expo app, its path salted as the device salts it. */
export const expectRoute = async (page: Page, route: string): Promise<void> => {
  if (!pathRouting()) {
    await expect.poll(() => routeOf(page)).toBe(route);
    return;
  }
  await expect
    .poll(async () => {
      const expected = await callExpoHook(page, "routePath", route);
      if (typeof expected !== "string") return `#${route} opens no path`;
      const shown = routeOf(page);
      return shown === expected ? route : `${shown}, not ${expected}`;
    })
    .toBe(route);
};
