/** The web keeps its Web Push subscription across a sign-out; the service worker drops pushes for an identity the device no longer runs. */
export const forgetPushRegistration: (
  currentNsec: string,
) => Promise<void> = () => Promise.resolve();
