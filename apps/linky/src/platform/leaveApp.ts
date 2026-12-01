/** Leaves the app for `url` in this tab, as a login callback expects. */
export const leaveApp = (url: string): void => globalThis.location.assign(url);
