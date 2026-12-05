/** Web links arrive as fragments (fragmentLinks.web.ts); the system hands the web app no URLs. */
export const listenForSystemLinks = (): (() => void) => () => {};

/** Nothing to forget on the web, where a sign-out reloads the page and its memory. */
export const forgetSystemLinks = (): void => {};
