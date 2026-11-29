import { expect, test, type Page } from "@playwright/test";
import {
  decodeSegment,
  encodeSegment,
} from "../../../linky/src/navigation/routes";

/**
 * A route is written as the Vite app's hash without `#`, its segments
 * URI-encoded: `chat/abc`, `advanced/mint/https%3A%2F%2Fmint`. The Vite app
 * opens it as `/#chat/abc`, the Expo app (project `expo`) as the path
 * `/chat/abc`, which shares the shape but escapes segments its own way.
 * Command fragments (`#add/…`, `#linkauth…`, tokens) are not routes.
 */
const pathRouting = (): boolean => test.info().project.name === "expo";

export const routeUrl = (route: string): string =>
  pathRouting()
    ? `/${route
        .split("/")
        .map((segment) => encodeSegment(decodeURIComponent(segment)))
        .join("/")}`
    : `/#${route}`;

/** The route the page shows, in the form `routeUrl` takes. */
export const routeOf = (page: Page): string => {
  const url = new URL(page.url());
  if (!pathRouting()) return url.hash.slice(1);
  return url.pathname
    .split("/")
    .filter(Boolean)
    .map((segment) => encodeURIComponent(decodeSegment(segment) ?? segment))
    .join("/");
};

export const gotoRoute = async (page: Page, route: string): Promise<void> => {
  await page.goto(routeUrl(route));
};

export const expectRoute = (page: Page, route: string): Promise<void> =>
  expect.poll(() => routeOf(page)).toBe(route);
