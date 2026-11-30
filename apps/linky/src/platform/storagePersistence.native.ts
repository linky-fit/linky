/** An app's files stay until it is uninstalled, so there is nothing to ask for. */
export const requestPersistentStorage = (): (() => void) => () => {};
