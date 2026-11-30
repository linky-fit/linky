import { expect, test, type Page } from "@playwright/test";

/**
 * A route is written as the Vite app's hash without `#`, its segments
 * URI-encoded: `chat/abc`, `advanced/mint/https%3A%2F%2Fmint`. The Vite app
 * opens it as `/#chat/abc`, the Expo app (project `expo`) as the path
 * `/chat/abc`, whose dynamic segments are `SaltedId`s. Command fragments
 * (`#add/…`, `#linkauth…`, tokens) are not routes.
 */
const pathRouting = (): boolean => test.info().project.name === "expo";

/** Whether the test runs against the Expo web build, for helpers whose screens differ between the apps. */
export const onExpoBuild = pathRouting;

export const routeUrl = (route: string): string =>
  pathRouting() ? `/${route}` : `/#${route}`;

/** The route the page shows, in the form `routeUrl` takes. */
export const routeOf = (page: Page): string => {
  const url = new URL(page.url());
  return pathRouting() ? url.pathname.slice(1) : url.hash.slice(1);
};

export const gotoRoute = async (page: Page, route: string): Promise<void> => {
  await page.goto(routeUrl(route));
};

export const expectRoute = (page: Page, route: string): Promise<void> =>
  expect.poll(() => routeOf(page)).toBe(route);
