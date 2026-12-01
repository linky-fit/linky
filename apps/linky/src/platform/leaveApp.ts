/** Leaves the app for `url` in this tab, as a login callback expects. */
export const leaveApp = async (url: string): Promise<void> =>
  globalThis.location.assign(url);
