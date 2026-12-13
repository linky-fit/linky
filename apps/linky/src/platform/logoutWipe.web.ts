import { IDENTITY_SECRET_KEYS } from "@linky-fit/linky-core/platform/identitySecrets";
import { sleep } from "@linky-fit/linky-core/utils/time";
import { IDENTITY_SWITCH_PENDING_STORAGE_KEY } from "../settings/identity/storedIdentitySwitch";
import {
  safeLocalStorageClear,
  safeLocalStorageGet,
  safeLocalStorageRemove,
  safeSessionStorageClear,
  tryLocalStorageSet,
} from "./browserStorage.web";

const KEY = "linky.logoutPending";
export const isLogoutPending = () => safeLocalStorageGet(KEY) === "1";
export const markLogoutPending = () =>
  tryLocalStorageSet(KEY, "1") && isLogoutPending();
export const onLogoutInAnotherTab = (cb: () => void) =>
  window.addEventListener(
    "storage",
    (e) => e.key === KEY && e.newValue && cb(),
  );

export const finishPendingLogout = async (): Promise<void> => {
  const deadline = Date.now() + 10_000;
  await navigator.locks.request("linky.logout", async () => {
    if (!isLogoutPending()) return;
    for (const k of [
      ...IDENTITY_SECRET_KEYS,
      IDENTITY_SWITCH_PENDING_STORAGE_KEY,
    ])
      safeLocalStorageRemove(k);
    if ("serviceWorker" in navigator)
      await Promise.all(
        (await navigator.serviceWorker.getRegistrations()).map((r) =>
          r.unregister(),
        ),
      );
    if ("caches" in globalThis)
      await Promise.all((await caches.keys()).map((k) => caches.delete(k)));
    for (;;) {
      try {
        const root = await navigator.storage?.getDirectory?.();
        if (root)
          for await (const name of root.keys())
            await root.removeEntry(name, { recursive: true });
        break;
      } catch {
        if (Date.now() >= deadline)
          throw new Error("Close other Linky tabs to finish logging out.");
        await sleep(250);
      }
    }
    const dbs = (await indexedDB.databases?.()) ?? [];
    await Promise.all(
      dbs.flatMap(({ name }) =>
        name
          ? [
              Promise.race([
                new Promise<void>((res, rej) => {
                  const req = indexedDB.deleteDatabase(name);
                  req.onsuccess = () => res();
                  req.onerror = () => rej(req.error);
                }),
                sleep(1_000),
              ]),
            ]
          : [],
      ),
    );
    safeSessionStorageClear();
    safeLocalStorageClear();
  });
};
