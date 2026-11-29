import type { Destination } from "./routes";

/** The browser's back button belongs to the browser; the top bar's back runs `goBack`. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- keeps the native signature
export const useBackFallback = (_from: Destination): void => {};
