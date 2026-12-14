import type { Route } from "./routes";

/** The browser's back button belongs to the browser; the top bar's back runs `useGoBack`. */
export const useBackFallback = (
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- keeps the native signature
  _from: Route,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- keeps the native signature
  _onBack?: () => void,
): void => {};
